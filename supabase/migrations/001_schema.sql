create extension if not exists pgcrypto;
create table games(
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 80),
 canonical_url text, display_url text, description text check(length(description)<=500),
 reset_time time, reset_timezone text, added_by uuid,
 approval_status text not null default 'pending' check(approval_status in('pending','approved','rejected')),
 created_at timestamptz default now(), updated_at timestamptz default now());
create unique index games_url_uq on games(canonical_url) where canonical_url is not null;
create unique index games_name_uq on games(lower(name));
create index games_status_idx on games(approval_status, created_at desc);
create table game_favourites(id uuid primary key default gen_random_uuid(), visitor_id uuid not null,
 game_id uuid not null references games(id) on delete cascade, created_at timestamptz default now(), unique(visitor_id,game_id));
create index fav_game_idx on game_favourites(game_id);
create table visitor_analytics(id bigserial primary key, anonymous_visitor_id uuid not null,
 event_type text not null check(event_type in('unique_visitor','daily_visitor','session','page_view')),
 event_date date not null default current_date, created_at timestamptz default now());
create unique index va_unique on visitor_analytics(anonymous_visitor_id) where event_type='unique_visitor';
create unique index va_daily on visitor_analytics(anonymous_visitor_id,event_date) where event_type='daily_visitor';
create table game_reports(id uuid primary key default gen_random_uuid(), game_id uuid not null references games(id) on delete cascade,
 reporter_id uuid, report_reason text not null check(length(report_reason) between 3 and 300),
 status text not null default 'open' check(status in('open','resolved','dismissed')), created_at timestamptz default now());
create table admin_users(user_id uuid primary key references auth.users(id) on delete cascade);
-- RLS: no direct anon/auth table access; everything goes through SECURITY DEFINER functions
alter table games enable row level security; alter table game_favourites enable row level security;
alter table visitor_analytics enable row level security; alter table game_reports enable row level security;
alter table admin_users enable row level security;
revoke all on games,game_favourites,visitor_analytics,game_reports,admin_users from anon,authenticated;
create or replace function is_admin() returns boolean language sql security definer set search_path=public stable
 as $$ select exists(select 1 from admin_users where user_id=auth.uid()) $$;
create or replace function canon(u text) returns text language plpgsql immutable as $$
declare s text:=lower(trim(u)); begin
 if s !~ '^https?://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]+)?(/.*)?$' then return null; end if;
 s:=regexp_replace(s,'^https?://(www\.)?',''); s:=regexp_replace(s,'[?#].*$',''); s:=regexp_replace(s,'/+$','');
 if s ~ '^(localhost|127\.|10\.|192\.168\.|0\.)' then return null; end if; return s; end $$;
create or replace function track_visit(p_visitor uuid,p_event text default 'page_view') returns void
 language plpgsql security definer set search_path=public as $$ begin
 if p_visitor is null or p_event not in('page_view','session') then return; end if;
 insert into visitor_analytics(anonymous_visitor_id,event_type) values(p_visitor,'unique_visitor') on conflict do nothing;
 insert into visitor_analytics(anonymous_visitor_id,event_type) values(p_visitor,'daily_visitor') on conflict do nothing;
 insert into visitor_analytics(anonymous_visitor_id,event_type) values(p_visitor,p_event); end $$;
create or replace function list_games(p_search text default '',p_sort text default 'recent')
 returns table(id uuid,name text,display_url text,description text,reset_time time,reset_timezone text,fav_count bigint,created_at timestamptz)
 language sql security definer set search_path=public stable as $$
 select g.id,g.name,g.display_url,g.description,g.reset_time,g.reset_timezone,
 (select count(*) from game_favourites f where f.game_id=g.id),g.created_at from games g
 where g.approval_status='approved' and g.name ilike '%'||replace(replace(p_search,'%',''),'_','')||'%'
 order by case when p_sort='popular' then (select count(*) from game_favourites f where f.game_id=g.id) end desc nulls last,
 g.created_at desc limit 200 $$;
create or replace function my_games(p_visitor uuid)
 returns table(id uuid,name text,display_url text,reset_time time,reset_timezone text,approval_status text)
 language sql security definer set search_path=public stable as $$
 select g.id,g.name,g.display_url,g.reset_time,g.reset_timezone,g.approval_status from game_favourites f
 join games g on g.id=f.game_id where f.visitor_id=p_visitor and g.approval_status<>'rejected' order by f.created_at $$;
create or replace function set_favourite(p_visitor uuid,p_game uuid,p_on boolean) returns void
 language plpgsql security definer set search_path=public as $$ begin
 if p_on then insert into game_favourites(visitor_id,game_id) select p_visitor,id from games
   where id=p_game and approval_status<>'rejected' on conflict do nothing;
 else delete from game_favourites where visitor_id=p_visitor and game_id=p_game; end if; end $$;
create or replace function submit_game(p_visitor uuid,p_name text,p_url text,p_desc text default null,p_reset time default null,p_tz text default null)
 returns jsonb language plpgsql security definer set search_path=public as $$
declare c text:=canon(p_url); gid uuid; begin
 if length(trim(coalesce(p_name,'')))<1 or c is null then raise exception 'Invalid name or URL'; end if;
 if p_tz is not null and not exists(select 1 from pg_timezone_names where name=p_tz) then raise exception 'Invalid timezone'; end if;
 select id into gid from games where canonical_url=c and approval_status<>'rejected';
 if gid is not null then perform set_favourite(p_visitor,gid,true); return jsonb_build_object('status','existing','id',gid); end if;
 if (select count(*) from games where added_by=p_visitor and created_at>now()-interval '1 hour')>=3 then raise exception 'Rate limit: try again later'; end if;
 insert into games(name,canonical_url,display_url,description,reset_time,reset_timezone,added_by)
 values(trim(p_name),c,trim(p_url),p_desc,p_reset,p_tz,p_visitor) returning id into gid;
 perform set_favourite(p_visitor,gid,true); return jsonb_build_object('status','submitted','id',gid); end $$;
create or replace function report_game(p_visitor uuid,p_game uuid,p_reason text) returns void
 language plpgsql security definer set search_path=public as $$ begin
 if (select count(*) from game_reports where reporter_id=p_visitor and created_at>now()-interval '1 day')>=10 then raise exception 'Rate limit'; end if;
 insert into game_reports(game_id,reporter_id,report_reason) values(p_game,p_visitor,p_reason); end $$;
-- admin (Supabase Auth user listed in admin_users)
create or replace function admin_stats() returns jsonb language plpgsql security definer set search_path=public as $$ begin
 if not is_admin() then raise exception 'forbidden'; end if;
 return jsonb_build_object(
 'unique_visitors',(select count(*) from visitor_analytics where event_type='unique_visitor'),
 'today_visitors',(select count(*) from visitor_analytics where event_type='daily_visitor' and event_date=current_date),
 'page_views',(select count(*) from visitor_analytics where event_type='page_view'),
 'sessions',(select count(*) from visitor_analytics where event_type='session'),
 'games_total',(select count(*) from games where approval_status='approved'),
 'games_user_added',(select count(*) from games where added_by is not null),
 'top',(select coalesce(jsonb_agg(t),'[]') from (select g.name,count(f.id) favs from games g left join game_favourites f on f.game_id=g.id group by g.id order by 2 desc limit 10) t)); end $$;
create or replace function admin_list_games() returns setof games language plpgsql security definer set search_path=public as $$ begin
 if not is_admin() then raise exception 'forbidden'; end if; return query select * from games order by created_at desc; end $$;
create or replace function admin_update_game(p_id uuid,p_name text,p_url text,p_status text,p_reset time,p_tz text) returns void
 language plpgsql security definer set search_path=public as $$ begin
 if not is_admin() then raise exception 'forbidden'; end if;
 update games set name=p_name,display_url=p_url,canonical_url=case when p_url is null or p_url='' then null else canon(p_url) end,
 approval_status=p_status,reset_time=p_reset,reset_timezone=p_tz,updated_at=now() where id=p_id; end $$;
create or replace function admin_list_reports() returns table(id uuid,game_id uuid,name text,report_reason text,status text,created_at timestamptz)
 language plpgsql security definer set search_path=public as $$ begin
 if not is_admin() then raise exception 'forbidden'; end if;
 return query select r.id,r.game_id,g.name,r.report_reason,r.status,r.created_at from game_reports r join games g on g.id=r.game_id order by r.created_at desc; end $$;
create or replace function admin_resolve_report(p_id uuid,p_status text) returns void language plpgsql security definer set search_path=public as $$ begin
 if not is_admin() then raise exception 'forbidden'; end if; update game_reports set status=p_status where id=p_id; end $$;
revoke execute on all functions in schema public from public;
grant execute on function track_visit,list_games,my_games,set_favourite,submit_game,report_game to anon,authenticated;
grant execute on function admin_stats,admin_list_games,admin_update_game,admin_list_reports,admin_resolve_report to authenticated;
-- Seed: URLs intentionally NULL (not invented); set them in the admin dashboard.
insert into games(name,approval_status) values('Krillion','approved'),('Wordle','approved'),('Context','approved'),('Orderno','approved'),
('Connxeo','approved'),('References','approved'),('Huedle','approved'),('Noillirk','approved'),('Chainle','approved'),('Unkriiion','approved'),('Krilocity','approved');
-- Make yourself admin: create a user in Supabase Auth, then
-- insert into admin_users select id from auth.users where email='you@example.com';
