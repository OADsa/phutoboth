create extension if not exists pgcrypto;

drop function if exists public.create_room(text,text);
drop function if exists public.delete_room(uuid);
drop function if exists public.apply_strip_frame(uuid,smallint,uuid,text,numeric,numeric,numeric,uuid);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code_hash text unique not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  recovery_hash text,
  creator_recovery_hash text,
  partner_recovery_hash text,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  deleted_at timestamptz
);
alter table public.rooms add column if not exists recovery_hash text;
alter table public.rooms add column if not exists creator_recovery_hash text;
alter table public.rooms add column if not exists partner_recovery_hash text;

create table if not exists public.room_members (
  room_id uuid references public.rooms(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  display_name text not null default 'Me' check (char_length(display_name) between 1 and 24),
  role text not null default 'member' check (role in ('creator','member')),
  joined_at timestamptz not null default now(),
  primary key (room_id,user_id)
);
create table if not exists public.strip_settings (
  room_id uuid references public.rooms(id) on delete cascade,
  field text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  primary key (room_id,field)
);
create table if not exists public.strip_frames (
  room_id uuid references public.rooms(id) on delete cascade,
  frame_index smallint not null check (frame_index between 0 and 3),
  photo_id uuid,
  storage_path text,
  crop_x numeric not null default 50,
  crop_y numeric not null default 50,
  crop_zoom numeric not null default 100,
  owner_id uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  primary key (room_id,frame_index)
);
create table if not exists public.strip_stickers (
  room_id uuid references public.rooms(id) on delete cascade,
  sticker_id text not null,
  sticker jsonb not null,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  primary key (room_id,sticker_id)
);
create table if not exists public.frame_reactions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms(id) on delete cascade,
  frame_index smallint not null check (frame_index between 0 and 3),
  reaction_type text not null check (reaction_type in ('heart','laugh','fire','miss-you')),
  note text check (note is null or char_length(note)<=60),
  author_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.join_attempts (
  user_id uuid references auth.users(id) on delete cascade,
  ip_hash text not null,
  failed_count integer not null default 0,
  locked_until timestamptz,
  last_attempt_at timestamptz not null default now(),
  primary key (user_id,ip_hash)
);
create table if not exists public.join_code_attempts (
  code_hash text primary key,
  failed_count integer not null default 0,
  locked_until timestamptz,
  last_attempt_at timestamptz not null default now()
);
create table if not exists public.reaction_attempts (
  user_id uuid references auth.users(id) on delete cascade primary key,
  last_attempt_at timestamptz not null default now(),
  count_in_window integer not null default 0
);
create table if not exists public.photo_upload_limits (
  user_id uuid references auth.users(id) on delete cascade primary key,
  window_started_at timestamptz not null default now(),
  upload_count integer not null default 0
);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('strip-photos','strip-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.is_room_member(target_room uuid)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.room_members where room_id=target_room and user_id=auth.uid())
 and exists(select 1 from public.rooms where id=target_room and deleted_at is null and expires_at>now());
$$;
create or replace function public.request_ip_hash()
returns text language sql stable as $$
 select encode(extensions.digest(coalesce((current_setting('request.headers',true)::json->>'x-forwarded-for'),'unknown'),'sha256'),'hex');
$$;
create or replace function public.is_room_member_path(path text)
returns boolean language sql stable security definer set search_path=public as $$
 select path ~ '^[0-9a-fA-F-]{36}/[^/]+$'
 and exists(select 1 from public.room_members m where m.room_id::text=split_part(path,'/',1) and m.user_id=auth.uid())
 and exists(select 1 from public.rooms r where r.id::text=split_part(path,'/',1) and r.deleted_at is null and r.expires_at>now());
$$;
create or replace function public.room_photo_count(room_id_text text)
returns integer language sql stable security definer set search_path=storage,public as $$
 select count(*)::integer from storage.objects
 where bucket_id='strip-photos' and name like room_id_text || '/%';
$$;

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.strip_settings enable row level security;
alter table public.strip_frames enable row level security;
alter table public.strip_stickers enable row level security;
alter table public.frame_reactions enable row level security;

drop policy if exists "members can read rooms" on public.rooms;
create policy "members can read rooms" on public.rooms for select using (public.is_room_member(id));
drop policy if exists "members can read members" on public.room_members;
create policy "members can read members" on public.room_members for select using (public.is_room_member(room_id));
drop policy if exists "members can read settings" on public.strip_settings;
create policy "members can read settings" on public.strip_settings for select using (public.is_room_member(room_id));
drop policy if exists "members can read frames" on public.strip_frames;
create policy "members can read frames" on public.strip_frames for select using (public.is_room_member(room_id));
drop policy if exists "members can read stickers" on public.strip_stickers;
create policy "members can read stickers" on public.strip_stickers for select using (public.is_room_member(room_id));
drop policy if exists "members can read reactions" on public.frame_reactions;
create policy "members can read reactions" on public.frame_reactions for select using (public.is_room_member(room_id));

create or replace function public.create_room(p_display_name text default 'Me')
returns jsonb language plpgsql security definer set search_path=public as $$
declare code text:=''; phrase text:=lower(substr(encode(extensions.gen_random_bytes(16),'hex'),1,20)); alphabet text:='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i integer; idx integer; r public.rooms;
begin
 if (select count(*) from public.rooms where created_by=auth.uid() and created_at>now()-interval '24 hours')>=5 then return jsonb_build_object('ok',false,'reason','rate_limited'); end if;
 for i in 1..13 loop idx:=get_byte(extensions.gen_random_bytes(1),0)%length(alphabet)+1; code:=code||substr(alphabet,idx,1); end loop;
 insert into public.rooms(code_hash,recovery_hash,creator_recovery_hash,created_by) values(encode(extensions.digest(code,'sha256'),'hex'),encode(extensions.digest(phrase,'sha256'),'hex'),encode(extensions.digest(phrase,'sha256'),'hex'),auth.uid()) returning * into r;
 insert into public.room_members(room_id,user_id,display_name,role) values(r.id,auth.uid(),coalesce(nullif(trim(p_display_name),''),'Me'),'creator');
 return jsonb_build_object('ok',true,'room_id',r.id,'role','creator','code',code,'recovery_phrase',phrase);
end; $$;

create or replace function public.join_room_by_code(p_code text,p_display_name text default 'Partner')
returns jsonb language plpgsql security definer set search_path=public as $$
declare target public.rooms; member_count integer; key text:=public.request_ip_hash(); attempt public.join_attempts; code_attempt public.join_code_attempts; normalized text:=upper(trim(coalesce(p_code,''))); code_digest text:=encode(extensions.digest(normalized,'sha256'),'hex'); partner_phrase text;
begin
 select * into target from public.rooms where rooms.code_hash=code_digest and deleted_at is null and expires_at>now() for update;
 if target.id is not null and exists(select 1 from public.room_members where room_id=target.id and user_id=auth.uid()) then
   update public.rooms set last_activity_at=now(),expires_at=now()+interval '30 days' where id=target.id;
   return jsonb_build_object('ok',true,'room_id',target.id,'role',(select role from public.room_members where room_id=target.id and user_id=auth.uid()));
 end if;
 select * into attempt from public.join_attempts where user_id=auth.uid() and ip_hash=key for update;
 select * into code_attempt from public.join_code_attempts where join_code_attempts.code_hash=code_digest for update;
 if (attempt.locked_until is not null and attempt.locked_until>now()) or (code_attempt.locked_until is not null and code_attempt.locked_until>now()) or length(normalized)<13 then return jsonb_build_object('ok',false,'reason','unavailable'); end if;
 select count(*) into member_count from public.room_members where room_id=target.id;
 if target.id is null or member_count>=2 then
   if attempt.user_id is null then insert into public.join_attempts values(auth.uid(),key,1,now()+interval '5 seconds',now()); else update public.join_attempts set failed_count=failed_count+1,last_attempt_at=now(),locked_until=now()+least(interval '1 hour',interval '5 seconds'*power(2,least(failed_count,10))) where user_id=auth.uid() and ip_hash=key; end if;
   insert into public.join_code_attempts(code_hash,failed_count,locked_until) values(code_digest,1,now()+interval '5 seconds') on conflict(code_hash) do update set failed_count=join_code_attempts.failed_count+1,last_attempt_at=now(),locked_until=now()+least(interval '1 hour',interval '5 seconds'*power(2,least(join_code_attempts.failed_count,10)));
   return jsonb_build_object('ok',false,'reason','unavailable');
 end if;
 delete from public.join_attempts where user_id=auth.uid() and ip_hash=key;
 partner_phrase:=lower(substr(encode(extensions.gen_random_bytes(16),'hex'),1,20));
 insert into public.room_members(room_id,user_id,display_name,role) values(target.id,auth.uid(),coalesce(nullif(trim(p_display_name),''),'Partner'),'member') on conflict do nothing;
 update public.rooms set partner_recovery_hash=encode(extensions.digest(partner_phrase,'sha256'),'hex'),last_activity_at=now(),expires_at=now()+interval '30 days' where id=target.id;
 return jsonb_build_object('ok',true,'room_id',target.id,'role','member','recovery_phrase',partner_phrase);
end; $$;

drop function if exists public.recover_creator(text,text,text);
create or replace function public.recover_member(p_code text,p_recovery_phrase text,p_display_name text default 'Me')
returns jsonb language plpgsql security definer set search_path=public as $$
declare target public.rooms; old_member uuid; recovered_role text; phrase_hash text:=encode(extensions.digest(lower(trim(p_recovery_phrase)),'sha256'),'hex');
begin
 select * into target from public.rooms where code_hash=encode(extensions.digest(upper(trim(p_code)),'sha256'),'hex') and (creator_recovery_hash=phrase_hash or partner_recovery_hash=phrase_hash) and expires_at>now() for update;
 if target.id is null then return jsonb_build_object('ok',false,'reason','unavailable'); end if;
 recovered_role:=case when target.creator_recovery_hash=phrase_hash then 'creator' else 'member' end;
 select user_id into old_member from public.room_members where room_id=target.id and role=recovered_role limit 1;
 if old_member<>auth.uid() then delete from public.room_members where room_id=target.id and role=recovered_role; insert into public.room_members(room_id,user_id,display_name,role) values(target.id,auth.uid(),coalesce(nullif(trim(p_display_name),''),'Me'),recovered_role); update public.rooms set created_by=case when recovered_role='creator' then auth.uid() else created_by end,last_activity_at=now(),expires_at=now()+interval '30 days' where id=target.id; end if;
 return jsonb_build_object('ok',true,'room_id',target.id,'role',recovered_role);
end; $$;

create or replace function public.apply_strip_setting(p_room_id uuid,p_field text,p_value jsonb)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_room_member(p_room_id) or p_field not in ('template','frameCount','filter','color','tilt','caption','label','frameLabel') or pg_column_size(p_value)>8192 then raise exception 'INVALID_SHARED_STATE'; end if;
 insert into public.strip_settings(room_id,field,value,updated_by) values(p_room_id,p_field,p_value,auth.uid()) on conflict(room_id,field) do update set value=excluded.value,updated_at=now(),updated_by=auth.uid();
 update public.rooms set last_activity_at=now(),expires_at=now()+interval '30 days' where id=p_room_id;
end; $$;

create or replace function public.apply_strip_frame(p_room_id uuid,p_frame_index smallint,p_photo_id uuid,p_storage_path text,p_crop_x numeric,p_crop_y numeric,p_crop_zoom numeric)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_room_member(p_room_id) or p_storage_path is null or p_storage_path not like p_room_id::text||'/%' then raise exception 'INVALID_SHARED_STATE'; end if;
 insert into public.strip_frames(room_id,frame_index,photo_id,storage_path,crop_x,crop_y,crop_zoom,owner_id,updated_by) values(p_room_id,p_frame_index,p_photo_id,p_storage_path,greatest(0,least(100,p_crop_x)),greatest(0,least(100,p_crop_y)),greatest(100,least(180,p_crop_zoom)),auth.uid(),auth.uid()) on conflict(room_id,frame_index) do update set photo_id=excluded.photo_id,storage_path=excluded.storage_path,crop_x=excluded.crop_x,crop_y=excluded.crop_y,crop_zoom=excluded.crop_zoom,owner_id=excluded.owner_id,updated_at=now(),updated_by=auth.uid();
 update public.rooms set last_activity_at=now(),expires_at=now()+interval '30 days' where id=p_room_id;
end; $$;
create or replace function public.reserve_photo_upload()
returns boolean language plpgsql security definer set search_path=public as $$
declare row public.photo_upload_limits;
begin
 select * into row from public.photo_upload_limits where user_id=auth.uid() for update;
 if row.user_id is null then insert into public.photo_upload_limits(user_id,window_started_at,upload_count) values(auth.uid(),now(),1); return true; end if;
 if row.window_started_at>now()-interval '1 hour' and row.upload_count>=40 then return false; end if;
 update public.photo_upload_limits set window_started_at=case when window_started_at<=now()-interval '1 hour' then now() else window_started_at end,upload_count=case when window_started_at<=now()-interval '1 hour' then 1 else upload_count+1 end where user_id=auth.uid();
 return true;
end; $$;
create or replace function public.clear_strip_frame(p_room_id uuid,p_frame_index smallint)
returns void language plpgsql security definer set search_path=public as $$
begin if not public.is_room_member(p_room_id) then raise exception 'NOT_A_MEMBER'; end if; delete from public.strip_frames where room_id=p_room_id and frame_index=p_frame_index; update public.rooms set last_activity_at=now() where id=p_room_id; end; $$;

create or replace function public.apply_strip_sticker(p_room_id uuid,p_sticker_id text,p_sticker jsonb,p_deleted boolean default false)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_room_member(p_room_id) or length(p_sticker_id)>80 or pg_column_size(p_sticker)>16384 then raise exception 'INVALID_SHARED_STATE'; end if;
 insert into public.strip_stickers(room_id,sticker_id,sticker,deleted_at,updated_by) values(p_room_id,p_sticker_id,coalesce(p_sticker,'{}'::jsonb),case when p_deleted then now() else null end,auth.uid()) on conflict(room_id,sticker_id) do update set sticker=excluded.sticker,deleted_at=excluded.deleted_at,updated_at=now(),updated_by=auth.uid();
 update public.rooms set last_activity_at=now(),expires_at=now()+interval '30 days' where id=p_room_id;
end; $$;

create or replace function public.add_reaction(p_room_id uuid,p_frame_index smallint,p_reaction_type text,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare a public.reaction_attempts;
begin
 if not public.is_room_member(p_room_id) or p_reaction_type not in ('heart','laugh','fire','miss-you') or char_length(coalesce(p_note,''))>60 then raise exception 'INVALID_REACTION'; end if;
 select * into a from public.reaction_attempts where user_id=auth.uid() for update;
 if a.user_id is not null and a.last_attempt_at>now()-interval '1 minute' and a.count_in_window>=12 then raise exception 'REACTION_RATE_LIMIT'; end if;
 if a.user_id is null then insert into public.reaction_attempts values(auth.uid(),now(),1); else update public.reaction_attempts set count_in_window=case when last_attempt_at>now()-interval '1 minute' then count_in_window+1 else 1 end,last_attempt_at=now() where user_id=auth.uid(); end if;
 insert into public.frame_reactions(room_id,frame_index,reaction_type,note,author_id) values(p_room_id,p_frame_index,p_reaction_type,nullif(trim(p_note),''),auth.uid());
end; $$;

create or replace function public.delete_room_rows(p_room_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin if not exists(select 1 from public.rooms where id=p_room_id and created_by=auth.uid()) then raise exception 'CREATOR_ONLY'; end if; delete from public.rooms where id=p_room_id; end; $$;

create or replace function public.update_member_name(p_room_id uuid,p_name text)
returns void language plpgsql security definer set search_path=public as $$ begin if not public.is_room_member(p_room_id) then raise exception 'NOT_A_MEMBER'; end if; update public.room_members set display_name=coalesce(nullif(trim(p_name),''),'Me') where room_id=p_room_id and user_id=auth.uid(); end; $$;

create or replace function public.cleanup_expired_rooms()
returns uuid[] language plpgsql security definer set search_path=public as $$
declare expired uuid[];
begin
 delete from public.join_code_attempts where last_attempt_at<now()-interval '24 hours';
 select coalesce(array_agg(id),'{}') into expired from public.rooms where expires_at<=now();
 delete from public.rooms where id=any(expired);
 return expired;
end; $$;

-- Supabase Storage owns storage.objects and enables RLS itself; do not alter that managed table here.
drop policy if exists "members can read room photos" on storage.objects;
create policy "members can read room photos" on storage.objects for select using (bucket_id='strip-photos' and public.is_room_member_path(name));
drop policy if exists "members can upload room photos" on storage.objects;
create policy "members can upload room photos" on storage.objects for insert with check (
  bucket_id='strip-photos'
  and public.is_room_member_path(name)
  and public.room_photo_count(regexp_replace(name,'/.*$','')) < 12
);
drop policy if exists "members can replace room photos" on storage.objects;
create policy "members can replace room photos" on storage.objects for update using (bucket_id='strip-photos' and public.is_room_member_path(name)) with check (bucket_id='strip-photos' and public.is_room_member_path(name));
drop policy if exists "members can delete room photos" on storage.objects;
create policy "members can delete room photos" on storage.objects for delete using (bucket_id='strip-photos' and public.is_room_member_path(name));

do $$ begin
 alter publication supabase_realtime add table public.strip_settings,public.strip_frames,public.strip_stickers,public.frame_reactions,public.room_members;
exception when duplicate_object then null;
end $$;

revoke all on function public.create_room(text) from public,anon;
revoke all on function public.join_room_by_code(text,text) from public,anon;
revoke all on function public.recover_member(text,text,text) from public,anon,authenticated;
revoke all on function public.apply_strip_setting(uuid,text,jsonb) from public,anon;
revoke all on function public.apply_strip_frame(uuid,smallint,uuid,text,numeric,numeric,numeric) from public,anon;
revoke all on function public.reserve_photo_upload() from public,anon;
revoke all on function public.clear_strip_frame(uuid,smallint) from public,anon;
revoke all on function public.apply_strip_sticker(uuid,text,jsonb,boolean) from public,anon;
revoke all on function public.add_reaction(uuid,smallint,text,text) from public,anon;
revoke all on function public.delete_room_rows(uuid) from public,anon;
revoke all on function public.update_member_name(uuid,text) from public,anon;
revoke all on function public.cleanup_expired_rooms() from public,anon,authenticated;
revoke all on function public.is_room_member(uuid) from public,anon;
revoke all on function public.request_ip_hash() from public,anon,authenticated;
revoke all on function public.is_room_member_path(text) from public,anon;
revoke all on function public.room_photo_count(text) from public,anon;
grant execute on function public.create_room(text) to authenticated;
grant execute on function public.join_room_by_code(text,text) to authenticated;
grant execute on function public.recover_member(text,text,text) to authenticated;
grant execute on function public.apply_strip_setting(uuid,text,jsonb) to authenticated;
grant execute on function public.apply_strip_frame(uuid,smallint,uuid,text,numeric,numeric,numeric) to authenticated;
grant execute on function public.reserve_photo_upload() to authenticated;
grant execute on function public.clear_strip_frame(uuid,smallint) to authenticated;
grant execute on function public.apply_strip_sticker(uuid,text,jsonb,boolean) to authenticated;
grant execute on function public.add_reaction(uuid,smallint,text,text) to authenticated;
grant execute on function public.delete_room_rows(uuid) to authenticated;
grant execute on function public.update_member_name(uuid,text) to authenticated;
grant execute on function public.delete_room_rows(uuid) to service_role;
grant execute on function public.cleanup_expired_rooms() to service_role;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.is_room_member_path(text) to authenticated;
grant execute on function public.room_photo_count(text) to authenticated;
grant select on table public.strip_settings, public.strip_frames, public.strip_stickers, public.room_members, public.frame_reactions to authenticated;

-- Do not schedule cleanup_expired_rooms directly with pg_cron. The cleanup
-- Edge Function must remove orphaned Storage objects before calling it.
do $$
begin
  if exists(select 1 from cron.job where jobname='frame-strip-cleanup') then
    perform cron.unschedule('frame-strip-cleanup');
  end if;
exception when undefined_table or undefined_function or invalid_schema_name then null;
end $$;
-- Authenticated-role smoke test (run while impersonating an authenticated user):
-- select has_function_privilege('authenticated','public.is_room_member(uuid)','execute'),
--        has_function_privilege('authenticated','public.is_room_member_path(text)','execute');
