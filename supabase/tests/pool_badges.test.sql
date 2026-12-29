-- Reading one meetup cannot clear later notices, another recipient or another meetup.
\set ON_ERROR_STOP on
begin;
create function pg_temp.mk_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change,
    email_change_token_new, email_change_token_current, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    p_name || '.' || replace(v_id::text, '-', '') || '@test.local', '',
    now(), now(), now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('full_name', p_name),
    '', '', '', '', '', ''
  );
  return v_id;
end $$;

create function pg_temp.act_as(p_profile uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_profile)::text, true);
end $$;

create temporary table fixture as
  select pg_temp.mk_user('Organizer') as org, pg_temp.mk_user('Pool') as sub,
         pg_temp.mk_user('Regular') as player, pg_temp.mk_user('All roles') as overlap,
         pg_temp.mk_user('Away') as away,
         gen_random_uuid() as league, gen_random_uuid() as season, gen_random_uuid() as meetup;
grant select on fixture to authenticated;

insert into public.leagues(id, name, created_by) select league, 'Roles', org from fixture;
insert into public.league_members(league_id, profile_id)
  select league, unnest(array[sub, player, overlap, away]) from fixture;
insert into public.seasons(id, league_id, name) select season, league, 'Winter' from fixture;
insert into public.league_sessions(id, season_id, sequence, date_time, location)
  select meetup, season, 1, now() + interval '7 days', 'Hall' from fixture;

set local role authenticated;
do $$
declare
  f fixture%rowtype;
  t uuid;
  first_notice text;
  next_notice text;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id in (f.sub,f.away);
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  perform public.change_sub_pool(f.meetup,'post',t);
  if exists(select from public.unread_pool_updates() where session_id=f.meetup) then
    raise exception 'Organizer badged for own post';
  end if;
  perform pg_temp.act_as(f.sub);
  select notice_id into strict first_notice from public.unread_pool_updates()
    where session_id=f.meetup and league_id=f.league and season_id=f.season and message like '%posted%';
  perform pg_temp.act_as(f.player);
  if exists(select from public.unread_pool_updates() where session_id=f.meetup) then
    raise exception 'Unrelated player saw pool updates';
  end if;
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'close',t);
  perform pg_temp.act_as(f.sub);
  perform public.read_pool_updates(f.meetup,first_notice);
  select notice_id into strict next_notice from public.unread_pool_updates()
    where session_id=f.meetup and message like '%closed%';
  perform public.read_pool_updates(gen_random_uuid(),next_notice);
  if not exists(select from public.unread_pool_updates() where session_id=f.meetup) then
    raise exception 'Wrong meetup cleared';
  end if;
  perform public.read_pool_updates(f.meetup,next_notice);
  if exists(select from public.unread_pool_updates() where session_id=f.meetup) then
    raise exception 'Read badge remained';
  end if;
  if not exists(select from public.unread_pool_updates(f.meetup) where notice_id=next_notice)
    or exists(select from public.unread_pool_updates(gen_random_uuid())) then
    raise exception 'Read email link did not resolve to the right notice'; end if;
  perform pg_temp.act_as(f.player);
  if exists(select from public.unread_pool_updates(f.meetup)) then raise exception 'Email link leaked'; end if;
  perform pg_temp.act_as(f.away);
  select notice_id into strict next_notice from public.unread_pool_updates() where session_id=f.meetup;
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'post',t);
  perform pg_temp.act_as(f.sub);
  select notice_id into strict first_notice from public.unread_pool_updates() where session_id=f.meetup;
  perform public.read_pool_updates(f.meetup,first_notice);
  update public.notification_settings set game_is_on=false where profile_id=f.sub;
  perform pg_temp.act_as(f.away);
  perform public.read_pool_updates(f.meetup,(select notice_id from public.unread_pool_updates()));
  perform public.change_sub_pool(f.meetup,'claim',t);
  perform public.change_sub_pool(f.meetup,'release');
  perform public.change_sub_pool(f.meetup,'available');
  perform public.change_sub_pool(f.meetup,'claim',t);
end $$;
reset role;
update sevenbam_private.pool_notices set visible_at=visible_at-interval '2 minutes'
  where session_id=(select meetup from fixture) and visible_at>now();
set local role authenticated;
do $$
declare f fixture%rowtype; actor uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.sub);
  if exists(select from public.unread_pool_updates())
    or exists(select from public.unread_pool_updates(f.meetup) where message not like '%posted for%')
    or jsonb_array_length(public.season_sub_pool(f.season)->f.meetup::text->'notices')<>3
    then raise exception 'Held activity leaked into inbox, link or history'; end if;
  perform public.read_pool_updates(f.meetup,'9223372036854775807');
  foreach actor in array array[f.org,f.away] loop
    perform pg_temp.act_as(actor);
    if exists(select from public.unread_pool_updates())
      or jsonb_array_length(public.season_sub_pool(f.season)->f.meetup::text->'notices')<>3
      then raise exception 'Player activity visible before three minutes'; end if;
  end loop;
end $$;
reset role;
update sevenbam_private.pool_notices set visible_at=visible_at-interval '1 minute'
  where session_id=(select meetup from fixture) and visible_at>now();
set local role authenticated;
do $$
declare f fixture%rowtype; next_notice text; history jsonb;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.sub);
  history:=public.season_sub_pool(f.season)->f.meetup::text->'notices';
  if jsonb_array_length(history)<>4 or history->>0 not like '%filled%' or history::text like '%reopened%'
    then raise exception 'Expected prior history plus one final update, got %',history; end if;
  perform pg_temp.act_as(f.sub);
  select notice_id into strict next_notice from public.unread_pool_updates()
    where session_id=f.meetup and message='All seats have been filled!';
  perform public.read_pool_updates(f.meetup,next_notice);
  if not exists(select from public.unread_pool_updates(f.meetup) where notice_id=next_notice)
     or exists(select from public.unread_pool_updates() where session_id=f.meetup) then
    raise exception 'Read link lost the filled message or restored its badge'; end if;
  perform pg_temp.act_as(f.away);
  history:=public.season_sub_pool(f.season)->f.meetup::text->'notices';
  if jsonb_array_length(history)<>4 or history->>0 is distinct from 'Your seat at Table 1 is confirmed.'
    or exists(select from public.unread_pool_updates())
    then raise exception 'Expected one final unbadged receipt, got %',history; end if;
  perform pg_temp.act_as(f.org);
  history:=public.season_sub_pool(f.season)->f.meetup::text->'notices';
  if jsonb_array_length(history)<>4 or history->>0 is distinct from 'Away claimed a seat at Table 1.'
    or (select count(*) from public.unread_pool_updates() where message=history->>0)<>1
    then raise exception 'Expected one final organizer alert, got %',history; end if;
end $$;
reset role;
-- An organizer who remains a substitute after demotion loses private updates.
do $$
declare f fixture%rowtype;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set role='organizer',is_substitute=true
    where league_id=f.league and profile_id=f.overlap;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'available');
  update sevenbam_private.pool_notices set visible_at=now() where session_id=f.meetup;
  perform pg_temp.act_as(f.overlap);
  if not exists(select from public.unread_pool_updates() where message like 'Pool is available%')
    then raise exception 'Organizer did not see private offer'; end if;
  perform pg_temp.act_as(f.org);
  update public.league_members set role='member' where league_id=f.league and profile_id=f.overlap;
  perform pg_temp.act_as(f.overlap);
  if exists(select from public.unread_pool_updates(f.meetup) where message like 'Pool is available%')
    or public.season_sub_pool(f.season)->f.meetup::text->'notices' ? 'Pool is available to sub.'
    then raise exception 'Former organizer retained private notices'; end if;
  perform public.set_session_attendance(f.meetup,'out');
  perform public.change_sub_pool(f.meetup,'available');
  perform public.set_session_attendance(f.meetup,'in');
  if exists(select from public.notification_outbox where session_id=f.meetup
        and subject_id=f.overlap and pool_available and sent_at is null)
    or exists(select from sevenbam_private.pool_notices where session_id=f.meetup
        and subject_player=f.overlap and visible_at>now())
    then raise exception 'Returning regular left a stale availability alert'; end if;
end $$;
rollback;
