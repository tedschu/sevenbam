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

-- A regular who declined must join the pool before claiming a private post.
savepoint returning_regular;
insert into public.league_members(league_id,profile_id)
  select league,pg_temp.mk_user('Sixth member') from fixture;
set local role authenticated;
do $$
declare
  f fixture%rowtype;
  first_table uuid;
  second_table uuid;
  board jsonb;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.player);
  perform public.set_session_attendance(f.meetup,'out');
  perform pg_temp.act_as(f.org);
  perform public.draw_league_session(f.meetup);
  select id into strict first_table from public.matches where session_id=f.meetup and table_number=1;
  select id into strict second_table from public.matches where session_id=f.meetup and table_number=2;
  perform public.change_sub_pool(f.meetup,'post',second_table);
  perform pg_temp.act_as(f.player);
  board := public.season_sub_pool(f.season)->f.meetup::text;
  if board is not null then raise exception 'Private board leaked: %',board; end if;
  begin
    insert into public.match_players(match_id,player_id) values(second_table,f.player);
    raise exception 'Raw insert bypassed claim';
  exception when insufficient_privilege then null; end;
  begin
    perform public.change_sub_pool(f.meetup,'available');
    raise exception 'Regular joined the pool';
  exception when raise_exception then
    if sqlerrm not like 'This player is not eligible%' then raise; end if;
  end;
  begin
    perform public.change_sub_pool(f.meetup,'claim',second_table);
    raise exception 'Non-sub claimed a private post';
  exception when raise_exception then
    if sqlerrm not like 'This player is not eligible%' then raise; end if;
  end;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_substitute=true where league_id=f.league and profile_id=f.player;
  perform pg_temp.act_as(f.player);
  begin
    perform public.change_sub_pool(f.meetup,'claim',first_table);
    raise exception 'Unposted seat claimed';
  exception when raise_exception then
    if sqlerrm not like 'That opening%' then raise; end if;
  end;
  perform public.change_sub_pool(f.meetup,'claim',second_table);
  if not exists(select from public.match_players where match_id=second_table and player_id=f.player and substitute_seat)
    or not exists(select from public.league_members where profile_id=f.player and league_id=f.league and is_substitute)
    or (public.season_sub_pool(f.season)->f.meetup::text->'people'->0->>'seated_at') is distinct from '2'
    then raise exception 'Incorrect regular claim'; end if;
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'post',first_table);
  perform pg_temp.act_as(f.player);
  begin
    perform public.change_sub_pool(f.meetup,'claim',first_table);
    raise exception 'Second seat accepted';
  exception when raise_exception then
    if sqlerrm not like 'This player already has a seat%' then raise; end if;
  end;
  perform public.change_sub_pool(f.meetup,'release');
  if not exists(select from public.session_attendance where session_id=f.meetup
    and profile_id=f.player and status='out') then raise exception 'Lost explicit decline'; end if;
  perform public.change_sub_pool(f.meetup,'available');
  perform public.change_sub_pool(f.meetup,'claim',second_table);
  perform pg_temp.act_as(f.org);
  perform public.draw_league_session(f.meetup);
  if (select count(*) from public.match_players mp join public.matches m on m.id=mp.match_id
      where m.session_id=f.meetup and mp.player_id=f.player)<>1 then raise exception 'Lost claim on redraw'; end if;
end $$;
rollback to returning_regular;

-- Removing pool access keeps an assignment and a self-claim through redraw.
savepoint role_removal;
set local role authenticated;
do $$
declare
  f fixture%rowtype;
  t uuid;
  later uuid;
  board jsonb;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set role='organizer',is_regular=false,is_substitute=true
    where league_id=f.league and profile_id=f.sub;
  update public.league_members set is_substitute=true
    where league_id=f.league and profile_id=f.overlap;
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id=f.away;
  insert into public.league_sessions(season_id,sequence,date_time,location)
    values(f.season,2,now()+interval '14 days','Next') returning id into later;
  perform pg_temp.act_as(f.overlap);
  perform public.set_session_attendance(f.meetup,'out');
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'available');
  perform public.change_sub_pool(later,'available');
  perform pg_temp.act_as(f.org);
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  perform public.change_sub_pool(f.meetup,'assign',t,f.sub);
  perform public.change_sub_pool(f.meetup,'post',t);
  perform pg_temp.act_as(f.overlap);
  perform public.change_sub_pool(f.meetup,'claim',t);
  perform pg_temp.act_as(f.org);
  update public.league_members set is_substitute=false
    where league_id=f.league and profile_id in (f.sub,f.overlap);
  perform public.draw_league_session(f.meetup);
  perform public.draw_league_session(f.meetup);
  if (select count(distinct mp.player_id) from public.matches m join public.match_players mp on m.id=mp.match_id
    where m.session_id=f.meetup and mp.player_id in (f.sub,f.overlap))<>2
    then raise exception 'Role change lost a confirmed substitute'; end if;
  perform public.draw_league_session(later);
  select id into strict t from public.matches where session_id=later;
  perform public.change_sub_pool(later,'post',t);
  perform pg_temp.act_as(f.sub);
  board:=public.season_sub_pool(f.season);
  if not exists(select from jsonb_array_elements(board->f.meetup::text->'people') p
        where p->>'id'=f.sub::text and p->>'reply'='confirmed')
    or exists(select from jsonb_array_elements(board->later::text->'people') p where p->>'id'=f.sub::text)
    then raise exception 'Incorrect retained seat or future candidate'; end if;
  begin
    perform public.change_sub_pool(later,'claim',t);
    raise exception 'Former substitute claimed another opening';
  exception when raise_exception then
    if sqlerrm not like 'This player is not eligible%' then raise; end if;
  end;
  perform public.change_sub_pool(f.meetup,'release');
  perform pg_temp.act_as(f.overlap);
  perform public.change_sub_pool(f.meetup,'release');
  if exists(select from public.matches m join public.match_players mp on m.id=mp.match_id
    where m.session_id=f.meetup and mp.player_id in (f.sub,f.overlap))
    or not exists(select from public.matches where session_id=f.meetup and pool_slots=1)
    then raise exception 'Release lost the original private posting'; end if;
end $$;
reset role;
do $$
begin
  if exists(select from sevenbam_private.sub_replies r join fixture f on r.profile_id=f.sub
    where r.status='available') then raise exception 'Stale availability retained'; end if;
end $$;
rollback to role_removal;

-- A substitute who released a seat is assumed in upon becoming a regular.
savepoint promote_after_release;
set local role authenticated;
do $$
declare f fixture%rowtype; t uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id in (f.sub,f.away);
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  perform public.change_sub_pool(f.meetup,'post',t);
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'claim',t);
  perform public.change_sub_pool(f.meetup,'release');
  if exists(select from public.session_attendance where session_id=f.meetup and profile_id=f.sub)
    then raise exception 'Pool release recorded a decline'; end if;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=true where league_id=f.league and profile_id=f.sub;
  if not exists(select from public.session_attendance_summary where session_id=f.meetup
    and going=4 and no_answer=4 and not_going=0)
    then raise exception 'Promoted player missing from assumed attendance'; end if;
  perform public.draw_league_session(f.meetup);
  if not exists(select from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=f.meetup and mp.player_id=f.sub)
    then raise exception 'Promoted player missing from regular draw'; end if;
  perform pg_temp.act_as(f.sub);
  perform public.set_session_attendance(f.meetup,'out');
  perform pg_temp.act_as(f.org);
  perform public.draw_league_session(f.meetup);
  if exists(select from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=f.meetup and mp.player_id=f.sub)
    then raise exception 'Explicit decline ignored after promotion'; end if;
end $$;
rollback to promote_after_release;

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
  if exists(select from public.session_attendance where session_id=f.meetup and profile_id=f.sub)
    then raise exception 'My Matches release recorded a decline'; end if;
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
