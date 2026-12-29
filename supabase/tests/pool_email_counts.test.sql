-- Group pool counts across rapid claims and recheck eligibility before sending.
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

-- Check both email paths with two organizers, one also in the pool.
savepoint organizer_email;
do $$
declare f fixture%rowtype; t uuid; action text;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id in (f.sub,f.away);
  update public.league_members set role='organizer',is_regular=false,is_substitute=true
    where league_id=f.league and profile_id=f.overlap;
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  perform pg_temp.act_as(f.overlap);
  foreach action in array array['post','close'] loop
    perform public.change_sub_pool(f.meetup,action,t);
    if exists(select from public.notification_outbox where session_id=f.meetup
         and recipient_id=f.overlap and sent_at is null)
      or (select count(*) from public.notification_outbox where session_id=f.meetup
         and sent_at is null and recipient_id=f.org and pool_message is not null)<>1
      or (select count(distinct recipient_id) from public.notification_outbox where session_id=f.meetup
         and sent_at is null and recipient_id in (f.sub,f.away) and pool_event is not null)<>2
      then raise exception 'Incorrect recipients for %',action; end if;
    update public.notification_outbox set sent_at=now() where session_id=f.meetup;
  end loop;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'available');
  if (select count(*) from public.notification_outbox where session_id=f.meetup and pool_available
      and recipient_id in (f.org,f.overlap))<>2 then raise exception 'Missing organizer availability email'; end if;
  update public.notification_outbox set sent_at=now() where session_id=f.meetup;
  perform pg_temp.act_as(f.org);
  perform public.change_sub_pool(f.meetup,'assign',t,f.sub);
  update public.notification_outbox set created_at=now()-interval '4 minutes' where session_id=f.meetup;
  if exists(select from public.notification_outbox where session_id=f.meetup and recipient_id=f.org and sent_at is null)
    or not exists(select from public.pending_notifications where session_id=f.meetup
      and recipient_name='All roles' and pool_message like '%was assigned%' and deliverable)
    or not exists(select from public.pending_notifications where session_id=f.meetup
      and recipient_name='Pool' and pool_message like 'Your seat%' and deliverable)
    then raise exception 'Incorrect assignment emails'; end if;
end $$;
rollback to organizer_email;

do $$
declare f fixture%rowtype; t uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular=false,is_substitute=true
    where league_id=f.league and profile_id<>f.org;
  perform public.draw_league_session(f.meetup);
  select id into strict t from public.matches where session_id=f.meetup;
  for i in 1..3 loop
    perform public.change_sub_pool(f.meetup,'post',t);
  end loop;
  update public.notification_outbox set created_at=now()-interval '1 minute'
    where session_id=f.meetup and pool_event='posted';
  if (select count(*) from public.pending_notifications where session_id=f.meetup
    and pool_event='posted' and pool_seats=3 and deliverable)<>4 then raise exception 'Expected 3 seats for 4 readers'; end if;
  update public.notification_outbox set sent_at=now() where session_id=f.meetup;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'claim',t);
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_event is not null)
    or exists(select from public.pending_notifications where session_id=f.meetup and pool_message like 'Your seat%')
    then raise exception 'Wrong delay for claim or receipt'; end if;
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=f.meetup and pool_event='claimed';
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=f.meetup and pool_claimants is not null;
  update sevenbam_private.pool_notices set visible_at=now()+interval '1 minute'
    where session_id=f.meetup and recipient=f.org and change_name is not null;
  perform pg_temp.act_as(f.player);
  perform public.change_sub_pool(f.meetup,'claim',t);
  if (select count(*) from sevenbam_private.pool_notices where session_id=f.meetup
      and recipient=f.org and visible_at>now() and message like '% claimed a seat at Table %')<>2
    or exists(select from public.pending_notifications where session_id=f.meetup and organizer_claims is not null)
    then raise exception 'Expected held notices and delayed organizer email'; end if;
  perform pg_temp.act_as(f.org);
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '179 seconds'
    where session_id=f.meetup and recipient=f.org and change_name is not null;
  if exists(select from public.unread_pool_updates() where session_id=f.meetup)
    then raise exception 'First claim escaped before the second timer ended'; end if;
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '1 second'
    where session_id=f.meetup and recipient=f.org and change_name is not null;
  if not exists(select from public.unread_pool_updates() where session_id=f.meetup
    and message=E'2 substitutes claimed seats!\nPool — Table 1\nRegular — Table 1\n1 seat is still available.')
    or (select count(*) from sevenbam_private.visible_pool_notices where session_id=f.meetup
      and recipient=f.org and message like '%claimed%')<>1
    then raise exception 'Expected one grouped in-app claim summary'; end if;
  perform public.read_pool_updates(f.meetup,(select notice_id from public.unread_pool_updates() where session_id=f.meetup));
  if exists(select from public.unread_pool_updates() where session_id=f.meetup)
    then raise exception 'Grouped read left an unread claim'; end if;
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_claimants is not null;
  if (select count(*) from public.pending_notifications where session_id=f.meetup
      and recipient_email like 'Organizer.%' and deliverable and remaining_posts=1
      and organizer_claims='[{"name":"Pool","table":1},{"name":"Regular","table":1}]'::jsonb)<>1
    then raise exception 'Expected one organizer email with both claims'; end if;
  if (select count(*) from public.notification_outbox where session_id=f.meetup and pool_event='claimed'
    and sent_at is null and created_at=now())<>2 then raise exception 'Claim did not restart delay'; end if;
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_event='claimed';
  if (select count(*) from public.pending_notifications where session_id=f.meetup and pool_seats=1
      and pool_event='claimed' and deliverable)<>2 then raise exception 'Missing grouped count'; end if;
  if (select count(*) from sevenbam_private.pool_notices where session_id=f.meetup
      and recipient in (f.away,f.overlap) and message='Only 1 seat left!' and visible_at>now())<>2
    then raise exception 'Expected the same one-seat headline for both remaining substitutes'; end if;
  -- Also exercise a burst with all three claims inside the quiet period.
  update public.notification_outbox set created_at=now()-interval '30 seconds'
    where session_id=f.meetup and pool_event='claimed';
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_event='claimed')
    then raise exception 'Intermediate count visible during burst'; end if;
  if not exists(select from public.notification_outbox where session_id=f.meetup
    and recipient_id=f.overlap and pool_event='claimed' and sent_at is null)
    then raise exception 'Expected held one-seat alert for final claimant'; end if;
  perform pg_temp.act_as(f.overlap);
  perform public.change_sub_pool(f.meetup,'claim',t);
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_receipt and recipient_id=f.overlap;
  if (select count(*) from public.notification_outbox where session_id=f.meetup
      and recipient_id=f.overlap and sent_at is null)<>1
    or not exists(select from public.pending_notifications where session_id=f.meetup
      and recipient_name='All roles' and pool_message='Your seat at Table 1 is confirmed.' and deliverable)
    then raise exception 'Final claimant should receive only their confirmation'; end if;
  if (select count(*) from public.notification_outbox where session_id=f.meetup
      and recipient_id=f.away and pool_event is not null and sent_at is null)<>1
    then raise exception 'Expected exactly one remaining email'; end if;
  update public.notification_outbox set created_at=now()-interval '179 seconds'
    where session_id=f.meetup and pool_event='filled';
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_event is not null)
    then raise exception 'Final email eligible too soon'; end if;
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_event='filled';
  if not exists(select from public.pending_notifications where session_id=f.meetup and pool_seats=0
    and pool_event='filled' and deliverable and recipient_email like 'Away.%')
    or exists(select from public.pending_notifications where session_id=f.meetup and pool_event='claimed')
    then raise exception 'Final count did not supersede previous updates'; end if;
  if (select count(*) from public.notification_outbox where session_id=f.meetup
      and pool_claimants is not null and recipient_id=f.org)<>2
    then raise exception 'Claims outside the window must stay separate'; end if;
  -- Replay the release two minutes into the hold, before the worker can send.
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=f.meetup and pool_event='filled';
  perform public.change_sub_pool(f.meetup,'release');
  if exists(select from public.notification_outbox where session_id=f.meetup and f.overlap=any(pool_claimants))
    then raise exception 'Released claim retained in organizer email'; end if;
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=f.meetup and pool_event='reopened';
  if exists(select from public.notification_outbox where session_id=f.meetup
      and pool_event='filled' and sent_at is null)
    or (select count(*) from public.notification_outbox where session_id=f.meetup
      and recipient_id=f.away and pool_event='reopened' and sent_at is null)<>1
    or exists(select from public.pending_notifications where session_id=f.meetup and pool_event is not null)
    then raise exception 'Early release should replace the filled notice with a held invitation'; end if;

  -- A reclaim replaces the invitation and starts a fresh three-minute hold.
  perform public.change_sub_pool(f.meetup,'available');
  perform public.change_sub_pool(f.meetup,'claim',t);
  update public.notification_outbox set created_at=created_at-interval '2 minutes'
    where session_id=f.meetup and pool_event is not null and sent_at is null;
  if exists(select from public.notification_outbox where session_id=f.meetup and pool_event='reopened')
    or exists(select from public.pending_notifications where session_id=f.meetup and pool_event is not null)
    then raise exception 'Reclaim did not replace and restart the hold'; end if;
  update public.notification_outbox set created_at=created_at-interval '1 minute'
    where session_id=f.meetup and pool_event='filled' and sent_at is null;
  if (select count(*) from public.pending_notifications where session_id=f.meetup
      and recipient_email like 'Away.%' and pool_event='filled' and pool_seats=0 and deliverable)<>1
    then raise exception 'Expected only the final filled notice'; end if;

  -- A later release leaves the delivered email intact and delays the new invitation.
  update public.notification_outbox set created_at=now()-interval '5 minutes',
    sent_at=now()-interval '2 minutes'
    where session_id=f.meetup and recipient_id=f.away and pool_event='filled' and sent_at is null;
  perform public.change_sub_pool(f.meetup,'release');
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_event='reopened')
    then raise exception 'Reopening invitation sent too early'; end if;
  update public.notification_outbox set created_at=now()-interval '3 minutes'
    where session_id=f.meetup and pool_event='reopened';
  if (select count(*) from public.notification_outbox where session_id=f.meetup
      and recipient_id=f.away and pool_event='filled' and sent_at is not null)<>1
    or (select count(*) from public.pending_notifications where session_id=f.meetup
      and recipient_email like 'Away.%' and pool_event='reopened' and pool_seats=1
      and deliverable and pool_can_claim)<>1
    then raise exception 'Late release must send a separate invitation'; end if;
  perform pg_temp.act_as(f.away);
  perform public.change_sub_pool(f.meetup,'unavailable');
  if exists(select from public.pending_notifications where session_id=f.meetup and pool_event is not null
    and deliverable) then raise exception 'Unavailable member received count'; end if;
end $$;
-- A release resets the same timer and replaces the withdrawn claim.
do $$
declare f fixture%rowtype; meetup_id uuid:=gen_random_uuid(); t uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  insert into public.league_sessions(id,season_id,sequence,date_time,location)
    values(meetup_id,f.season,2,now()+interval '14 days','Hall');
  perform public.draw_league_session(meetup_id);
  select id into strict t from public.matches where session_id=meetup_id;
  perform public.change_sub_pool(meetup_id,'post',t);
  perform public.change_sub_pool(meetup_id,'post',t);
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(meetup_id,'claim',t);
  perform pg_temp.act_as(f.player);
  perform public.change_sub_pool(meetup_id,'claim',t);
  update public.notification_outbox set created_at=now()-interval '1 minute'
    where session_id=meetup_id and pool_claimants is not null;
  update sevenbam_private.pool_notices set visible_at=now()+interval '2 minutes'
    where session_id=meetup_id and recipient=f.org and change_name is not null;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(meetup_id,'release');
  if (select count(*) from public.notification_outbox where session_id=meetup_id
      and recipient_id=f.org and pool_claimants is not null)<>1
    or exists(select from public.pending_notifications where session_id=meetup_id and kind='dropout'
      and recipient_email like 'Organizer.%')
    or (select count(*) from sevenbam_private.pool_notices where session_id=meetup_id
      and recipient=f.org and visible_at>now() and (message like '% claimed %' or message like '% released %'))<>2
    then raise exception 'Expected one organizer email and two held player updates'; end if;
  update public.notification_outbox set created_at=created_at-interval '2 minutes'
    where session_id=meetup_id and pool_claimants is not null;
  if exists(select from public.pending_notifications where session_id=meetup_id and organizer_claims is not null)
    then raise exception 'Release did not restart timer'; end if;
  update public.notification_outbox set created_at=created_at-interval '1 minute'
    where session_id=meetup_id and pool_claimants is not null;
  if not exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Organizer.%' and deliverable and remaining_posts=1
      and organizer_claims='[{"name":"Regular","table":1}]'::jsonb
      and organizer_releases='[{"name":"Pool","table":1}]'::jsonb)
    then raise exception 'Incorrect mixed organizer summary'; end if;
  update public.notification_settings set someone_drops_out=false where profile_id=f.org;
  if not exists(select from public.pending_notifications where session_id=meetup_id
      and deliverable and organizer_claims is not null and organizer_releases is null)
    then raise exception 'Release opt-out should preserve claim'; end if;

  -- The release resets both timers. In-app history is independent of email opt-outs.
  perform pg_temp.act_as(f.org);
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '179 seconds'
    where session_id=meetup_id and recipient=f.org and change_name is not null;
  if exists(select from public.unread_pool_updates() where session_id=meetup_id)
    then raise exception 'Mixed update visible before release timer expired'; end if;
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '1 second'
    where session_id=meetup_id and recipient=f.org and change_name is not null;
  if not exists(select from public.unread_pool_updates() where session_id=meetup_id
    and message=E'Substitute update\nRegular claimed a seat — Table 1\nPool released a seat — Table 1\n1 seat is still available.')
    or jsonb_array_length(public.season_sub_pool(f.season)->meetup_id::text->'notices')<>3
    then raise exception 'Expected two prior posts and one mixed update'; end if;
  perform public.read_pool_updates(meetup_id,(select notice_id from public.unread_pool_updates() where session_id=meetup_id));
  if exists(select from public.unread_pool_updates() where session_id=meetup_id)
    then raise exception 'Mixed update did not clear'; end if;

  -- Replay the last minute of the hold with a replacement claim.
  update public.notification_settings set someone_drops_out=true where profile_id=f.org;
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=meetup_id and pool_claimants is not null;
  perform pg_temp.act_as(f.away);
  perform public.change_sub_pool(meetup_id,'claim',t);
  if (select count(*) from public.notification_outbox where session_id=meetup_id
      and recipient_id=f.org and pool_claimants is not null)<>1
    then raise exception 'Replacement claim split the organizer batch'; end if;
  update public.notification_outbox set created_at=created_at-interval '3 minutes'
    where session_id=meetup_id and pool_claimants is not null;
  if not exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Organizer.%' and deliverable and remaining_posts=0
      and organizer_claims='[{"name":"Regular","table":1},{"name":"Away","table":1}]'::jsonb
      and organizer_releases='[{"name":"Pool","table":1}]'::jsonb)
    then raise exception 'Incorrect refilled organizer summary'; end if;

  -- Two releases in one window leave a single pool invitation in each channel.
  perform public.change_sub_pool(meetup_id,'release');
  perform pg_temp.act_as(f.player);
  perform public.change_sub_pool(meetup_id,'release');
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '3 minutes'
    where session_id=meetup_id and recipient=f.overlap;
  update public.notification_outbox set created_at=created_at-interval '3 minutes'
    where session_id=meetup_id and recipient_id=f.overlap;
  perform pg_temp.act_as(f.overlap);
  if (select count(*) from public.pending_notifications where session_id=meetup_id
      and recipient_name='All roles' and pool_event='reopened' and pool_seats=2
      and pool_message='2 seats just opened up!' and deliverable)<>1
    or not exists(select from public.unread_pool_updates() where session_id=meetup_id
      and message='2 seats just opened up!')
    or jsonb_array_length(public.season_sub_pool(f.season)->meetup_id::text->'notices')<>3
    then raise exception 'Expected one two-seat reopening in both channels'; end if;
end $$;
-- Reclaiming cancels only the claimant's held availability email.
do $$
declare f fixture%rowtype; meetup_id uuid:=gen_random_uuid(); t uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  insert into public.league_sessions(id,season_id,sequence,date_time,location)
    values(meetup_id,f.season,3,now()+interval '21 days','Hall');
  perform public.draw_league_session(meetup_id);
  select id into strict t from public.matches where session_id=meetup_id;
  perform public.change_sub_pool(meetup_id,'post',t);
  perform public.change_sub_pool(meetup_id,'post',t);
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(meetup_id,'claim',t);
  perform pg_temp.act_as(f.player);
  perform public.change_sub_pool(meetup_id,'claim',t);
  update public.notification_outbox set created_at=now()-interval '1 minute'
    where session_id=meetup_id and pool_claimants is not null;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(meetup_id,'release');
  perform pg_temp.act_as(f.away);
  perform public.change_sub_pool(meetup_id,'available');
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(meetup_id,'available');
  update public.notification_outbox set created_at=now()-interval '2 minutes'
    where session_id=meetup_id and (pool_available or pool_receipt);
  if (select count(*) from sevenbam_private.pool_notices where session_id=meetup_id
      and recipient=f.org and visible_at>now() and message like '% is available to sub.')<>2
    or (select count(*) from public.notification_outbox where session_id=meetup_id
      and recipient_id=f.org and pool_available)<>2
    or exists(select from public.pending_notifications where session_id=meetup_id
      and pool_message like '% is available to sub.')
    then raise exception 'Expected held availability notices and emails'; end if;
  perform public.change_sub_pool(meetup_id,'claim',t);
  if (select count(*) from public.notification_outbox where session_id=meetup_id
      and recipient_id=f.sub and pool_receipt)<>1
    then raise exception 'Expected one personal receipt after reclaim'; end if;
  update public.notification_outbox set created_at=created_at-interval '2 minutes'
    where session_id=meetup_id;
  if exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Pool.%' and deliverable)
    or not exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Regular.%' and pool_message like 'Your seat%' and deliverable)
    then raise exception 'Reclaim should restart only the reclaiming player''s timer'; end if;
  update public.notification_outbox set created_at=created_at-interval '1 minute'
    where session_id=meetup_id;
  if not exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Pool.%' and pool_message='Your seat at Table 1 is confirmed.' and deliverable)
    then raise exception 'Missing final confirmation'; end if;
  if exists(select from public.notification_outbox where session_id=meetup_id and pool_available and subject_id=f.sub)
    or not exists(select from public.pending_notifications where session_id=meetup_id
      and deliverable and pool_message='Away is available to sub.')
    or not exists(select from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Organizer.%' and deliverable and remaining_posts=0
      and organizer_claims='[{"name":"Regular","table":1},{"name":"Pool","table":1}]'::jsonb
      and organizer_releases is null)
    then raise exception 'Incorrect availability or summary after reclaim'; end if;
  update sevenbam_private.pool_notices set visible_at=visible_at-interval '3 minutes'
    where session_id=meetup_id and visible_at>now();
  perform pg_temp.act_as(f.org);
  if public.season_sub_pool(f.season)->meetup_id::text->'notices'->>0 is distinct from
    E'2 substitutes claimed seats!\nRegular — Table 1\nPool — Table 1\nAll posted seats have been filled!'
    then raise exception 'Expected one final history entry with both active claims'; end if;
end $$;
-- Check all four final outcomes after two releases in the same window.
do $$
declare
  f fixture%rowtype; meetup_id uuid; t uuid; scenario record; member_id uuid;
  summary text; mail record;
begin
  select * into strict f from fixture;
  for scenario in select * from (values
    (4, array[]::uuid[], '[]'::jsonb, '["Pool","Regular"]'::jsonb),
    (5, array[f.sub], '["Pool"]'::jsonb, '["Regular"]'::jsonb),
    (6, array[f.player], '["Regular"]'::jsonb, '["Pool"]'::jsonb),
    (7, array[f.sub,f.player], '["Pool","Regular"]'::jsonb, '[]'::jsonb)
  ) as cases(seq,reclaims,claims,releases) loop
    perform pg_temp.act_as(f.org);
    meetup_id:=gen_random_uuid();
    insert into public.league_sessions(id,season_id,sequence,date_time,location)
      values(meetup_id,f.season,scenario.seq,now()+scenario.seq*interval '7 days','Hall');
    perform public.draw_league_session(meetup_id);
    select id into strict t from public.matches where session_id=meetup_id;
    perform public.change_sub_pool(meetup_id,'post',t);
    perform public.change_sub_pool(meetup_id,'post',t);
    update public.notification_outbox set sent_at=now() where session_id=meetup_id;
    foreach member_id in array array[f.sub,f.player] loop
      perform pg_temp.act_as(member_id);
      perform public.change_sub_pool(meetup_id,'claim',t);
    end loop;
    foreach member_id in array array[f.sub,f.player] loop
      perform pg_temp.act_as(member_id);
      perform public.change_sub_pool(meetup_id,'release');
    end loop;
    foreach member_id in array scenario.reclaims loop
      perform pg_temp.act_as(member_id);
      perform public.change_sub_pool(meetup_id,'available');
      perform public.change_sub_pool(meetup_id,'claim',t);
    end loop;
    perform pg_temp.act_as(f.org);
    update public.notification_outbox set created_at=now()-interval '3 minutes' where session_id=meetup_id;
    update sevenbam_private.pool_notices set visible_at=now() where session_id=meetup_id and visible_at>now();
    select * into strict mail from public.pending_notifications where session_id=meetup_id
      and recipient_email like 'Organizer.%' and deliverable;
    select message into strict summary from public.unread_pool_updates() where session_id=meetup_id;
    if jsonb_path_query_array(coalesce(mail.organizer_claims,'[]'), '$[*].name')<>scenario.claims
      or jsonb_path_query_array(coalesce(mail.organizer_releases,'[]'), '$[*].name')<>scenario.releases
      or mail.remaining_posts is distinct from jsonb_array_length(scenario.releases)
      or jsonb_array_length(public.season_sub_pool(f.season)->meetup_id::text->'notices')<>3
      or summary not like (case scenario.seq
        when 4 then '%Pool released a seat%Regular released a seat%2 seats are still available.'
        when 5 then '%Pool claimed a seat%Regular released a seat%1 seat is still available.'
        when 6 then '%Regular claimed a seat%Pool released a seat%1 seat is still available.'
        else '2 substitutes claimed seats!%Pool — Table 1%Regular — Table 1%All posted seats have been filled!' end)
    then raise exception 'Wrong organizer summary for case %: %',scenario.seq,summary; end if;
  end loop;
end $$;
rollback;
