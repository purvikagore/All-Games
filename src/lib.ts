import {createClient} from '@supabase/supabase-js';import {DateTime} from 'luxon';
export const sb=createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY);
export type Game={id:string;name:string;display_url:string|null;description?:string|null;reset_time:string|null;reset_timezone:string|null;fav_count?:number;approval_status?:string};
export function visitorId():string{try{let v=localStorage.getItem('dg_vid');if(!v){v=crypto.randomUUID();localStorage.setItem('dg_vid',v);}return v;}catch{return crypto.randomUUID();}}
// Reset logic: each game independent; luxon handles IANA zones + DST (plus days:1 keeps local wall-clock time)
export function nextReset(g:Game,now=DateTime.now()):DateTime|null{
 if(!g.reset_time||!g.reset_timezone)return null;const[h,m]=g.reset_time.split(':').map(Number);
 let d=now.setZone(g.reset_timezone).set({hour:h,minute:m,second:0,millisecond:0});if(!d.isValid)return null;
 if(d<=now)d=d.plus({days:1});return d;}
export const lastReset=(g:Game,now=DateTime.now())=>{const n=nextReset(g,now);return n?n.minus({days:1}):null;};
type Rec={completedAt:string};type Store={current:Record<string,Rec>;history:Record<string,string[]>};
export const loadStore=():Store=>{try{return JSON.parse(localStorage.getItem('dg_done')||'')}catch{return{current:{},history:{}}}};
export const saveStore=(s:Store)=>{try{localStorage.setItem('dg_done',JSON.stringify(s))}catch{}};
export function isDone(g:Game,s:Store,now=DateTime.now()){const r=s.current[g.id];if(!r)return false;const lr=lastReset(g,now);
 return !lr||DateTime.fromISO(r.completedAt)>=lr;} // unknown reset => stays done until manually undone
export const setDone=(s:Store,id:string,on:boolean):Store=>{const c={...s.current};const h={...s.history};
 if(on){const t=new Date().toISOString();c[id]={completedAt:t};h[id]=[...(h[id]||[]),t];}else delete c[id];return{current:c,history:h};};
// Future-ready (v2): adapters are separate from completion tracking
export interface GameAdapter{supports(g:Game):boolean;getNextReset?(g:Game):Promise<DateTime|null>;getPuzzleId?(g:Game):Promise<string|null>;}
export const adapters:GameAdapter[]=[];
