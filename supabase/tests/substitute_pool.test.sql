-- Internal substitute workflow under authenticated permissions.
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
  board jsonb;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id in (f.sub,f.away);
  update public.league_members set is_substitute=true
    where league_id=f.league and profile_id=f.overlap;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'available');
  perform public.change_sub_pool(f.meetup,'available');
  perform pg_temp.act_as(f.away);
  if public.season_sub_pool(f.season)::text like '%Pool%' then raise exception 'Peer availability leaked'; end if;
  perform pg_temp.act_as(f.org);
  board:=public.season_sub_pool(f.season)->f.meetup::text;
  if jsonb_array_length(board->'people')<>2 or jsonb_array_length(board->'notices')<>0
    then raise exception 'Expected 2 candidates and no visible availability notice yet: %',board; end if;
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  begin
    perform public.change_sub_pool(f.meetup,'assign',t,f.away);
    raise exception 'Assigned someone without consent';
  exception when raise_exception then
    if sqlerrm not like 'Choose a substitute%' then raise; end if;
  end;
  perform pg_temp.act_as(f.away);
  begin
    perform public.change_sub_pool(f.meetup,'post',t);
    raise exception 'Pool member posted seats';
  exception when raise_exception then
    if sqlerrm not like 'Only organizers%' then raise; end if;
  end;
  begin
    insert into public.match_players(match_id,player_id) values(t,f.away);
    raise exception 'Unposted private seat claimed directly';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'post',t);
  if exists(select from public.matches where id=t and needs_sub) then raise exception 'Public leak'; end if;
  begin
    perform public.publish_session_subs(f.meetup,'Town');
    raise exception 'Published a reserved opening';
  exception when raise_exception then
    if sqlerrm not like 'Close posted%' then raise; end if;
  end;
  perform pg_temp.act_as(f.away);
  perform public.change_sub_pool(f.meetup,'claim',t);
  perform pg_temp.act_as(f.sub);
  begin
    perform public.change_sub_pool(f.meetup,'claim',t);
    raise exception 'Stale claim accepted';
  exception when raise_exception then
    if sqlerrm not like 'That opening%' then raise; end if;
  end;
  perform pg_temp.act_as(f.away);
  perform public.change_sub_pool(f.meetup,'release');
  perform pg_temp.act_as(f.sub);
  board:=public.season_sub_pool(f.season)->f.meetup::text;
  if board->'tables'->0->>'posted' is distinct from '1'
    or (board->'notices') ? '1 seat just opened up!'
    or exists(select from public.matches where id=t and needs_sub)
    then raise exception 'Expected one private reopening: %',board; end if;
end $$;
reset role;
update sevenbam_private.pool_notices set visible_at=visible_at-interval '3 minutes'
  where session_id=(select meetup from fixture) and visible_at>now();
do $$
declare f fixture%rowtype;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.sub);
  if public.season_sub_pool(f.season)->f.meetup::text->'notices'->>0
    is distinct from '1 seat just opened up!' then raise exception 'Missing delayed reopening'; end if;
  perform pg_temp.act_as(f.away);
  if public.season_sub_pool(f.season)->f.meetup::text->'notices'->>0
      is distinct from 'You released your seat at Table 1.' then raise exception 'Missing receipt'; end if;
  perform pg_temp.act_as(f.org);
  if public.season_sub_pool(f.season)->f.meetup::text->'notices'->>0
    is distinct from 'Away released a seat at Table 1. The seat is back in the substitute pool.'
    then raise exception 'Missing organizer alert'; end if;
end $$;
-- Exercise the same eligibility lookup as the mail worker, without granting
-- the worker any access to private replies. Grants roll back with the fixture.
update public.notification_outbox set created_at=now()-interval '3 minutes'
  where session_id=(select meetup from fixture) and pool_event='reopened';
grant select on public.pending_notifications to service_role;
set local role service_role;
do $$
begin
  if not exists(select from public.pending_notifications where pool_message='1 seat just opened up!'
      and recipient_email like 'Pool.%' and deliverable and pool_can_claim)
    then raise exception 'Mail worker cannot see reopened seat'; end if;
end $$;
reset role;
do $$
declare f fixture%rowtype;
begin
  select * into strict f from fixture;
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_message like 'You released%')
    or (select count(*) from public.notification_outbox where session_id=f.meetup and recipient_id=f.away and pool_receipt)<>1
    then raise exception 'Expected one held release receipt'; end if;
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_receipt;
  if (select count(*) from public.notification_outbox where session_id=f.meetup and recipient_id=f.org
       and kind='dropout' and pool_message like 'Away released%')<>1
    or exists(select from public.notification_outbox where session_id=f.meetup and recipient_id=f.org
       and kind='dropout' and pool_message is null)
    or not exists(select from public.pending_notifications where session_id=f.meetup and deliverable
       and recipient_email like 'Away.%' and pool_message like 'You released%')
    or (select count(*) from public.pending_notifications where session_id=f.meetup
       and pool_message='1 seat just opened up!')<>1
    or not exists(select from public.pending_notifications where session_id=f.meetup and deliverable
       and pool_can_claim and recipient_email like 'Pool.%' and pool_message='1 seat just opened up!')
    then raise exception 'Incorrect release emails'; end if;
end $$;
set local role authenticated;
do $$
declare f fixture%rowtype; t uuid;
begin
  select * into strict f from fixture;
  select id into strict t from public.matches where session_id=f.meetup;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'claim',t);
  perform public.set_session_attendance(f.meetup,'out');
  if not exists(select from public.matches where id=t and pool_slots=1)
    then raise exception 'My Matches did not reopen the seat'; end if;
  perform public.change_sub_pool(f.meetup,'available');
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'assign',t,f.sub);
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'release');
  if exists(select from public.matches where id=t and pool_slots>0)
    then raise exception 'Reposted an assigned chair'; end if;
  perform public.change_sub_pool(f.meetup,'available');
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'assign',t,f.sub);
  perform public.draw_league_session(f.meetup);
  if not exists(select from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=f.meetup and mp.player_id=f.sub) then raise exception 'Lost assigned sub'; end if;
  perform pg_temp.act_as(f.away);
  update public.notification_settings set game_is_on=false where profile_id=f.away;
  perform public.change_sub_pool(f.meetup,'available');
  perform pg_temp.act_as(f.org);
  perform public.cancel_league_session(f.meetup);
  perform pg_temp.act_as(f.away);
  if public.season_sub_pool(f.season)->f.meetup::text->'notices'->>0
      is distinct from 'This meetup was canceled. No substitutes are needed.' then
    raise exception 'In-app cancellation missing after email opt-out';
  end if;
  perform pg_temp.act_as(f.sub);
  begin
    perform public.change_sub_pool(f.meetup,'available');
    raise exception 'Canceled meetup accepted a reply';
  exception when raise_exception then
    if sqlerrm not like 'This meetup%' then raise; end if;
  end;
end $$;
reset role;
do $$
declare f fixture%rowtype;
begin
  select * into strict f from fixture;
  if exists(select from public.pending_notifications where session_id=f.meetup
      and pool_message like '%claimed%' and recipient_email like 'Organizer.%' and deliverable)
    or exists(select from public.notification_outbox where session_id=f.meetup and pool_receipt and sent_at is null)
    or not exists(select from public.pending_notifications where session_id=f.meetup
      and pool_message like 'This meetup was canceled%' and recipient_email like 'Pool.%' and deliverable)
    or exists(select from public.notification_outbox where session_id=f.meetup
      and pool_event='posted' and recipient_id=f.away and sent_at is null)
    or exists(select from public.notification_outbox where session_id=f.meetup
      and recipient_id=f.away and pool_message like '%canceled%')
    or exists(select from public.notification_outbox where session_id=f.meetup
      and kind='pool' and recipient_id=f.player)
    then raise exception 'Incorrect pool email recipients'; end if;
end $$;
rollback;
