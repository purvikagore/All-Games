# Daily Games (v1 MVP core)
## Setup
1. Create a Supabase project. In SQL editor run `supabase/migrations/001_schema.sql` (schema, RLS, RPCs, seed of 11 games with NULL URLs).
2. Create an admin: Auth → Add user (email+password), then run `insert into admin_users select id from auth.users where email='you@example.com';`
3. `cp .env.example .env` and fill URL + **anon** key. Never put the service-role key in the frontend.
4. `npm install && npm run dev`
## Deploy (Cloudflare Pages)
Build command `npm run build`, output `dist`, set the two `VITE_` env vars.
## Security model
Tables have RLS enabled with no policies and all grants revoked; clients only call SECURITY DEFINER RPCs. Admin RPCs check `is_admin()` against `auth.uid()` (Supabase Auth) — never a client-supplied ID.
Visitor ID is a client UUID: counts are approximate and it acts like a bearer token for that visitor's favourites.
## Not yet done
Admin UI (RPCs exist), reorder, recovery code, Edge Function rate-limit by IP, automated tests.
