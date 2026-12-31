-- Check reminder timing, recipient selection, access and retry behavior.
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
update public.league_sessions set date_time=now()+interval '48 hours' where id=(select meetup from fixture);
update public.league_members set is_substitute=true,is_regular=false where profile_id=(select sub from fixture);
update public.notification_settings set game_is_on=false where profile_id=(select org from fixture);
select sevenbam_private.queue_availability();
do $$ begin
 if exists(select from public.notification_outbox where kind='availability') then raise exception 'Not opt-in'; end if;
end $$;

set local role authenticated;
do $$ declare f fixture%rowtype; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.player);
  begin
    insert into public.league_reminders values(f.league,48);
    raise exception 'Player changed reminders';
  exception when insufficient_privilege then null; end;
  perform public.set_session_attendance(f.meetup,'in');
  perform pg_temp.act_as(f.away);
  perform public.set_session_attendance(f.meetup,'out');
  perform pg_temp.act_as(f.org);
  insert into public.league_reminders values(f.league,24)
    on conflict(league_id) do update set league_id=excluded.league_id,hours_before=excluded.hours_before;
end $$;
reset role;
do $$ declare f fixture%rowtype; notice uuid; sub_notice uuid; pair uuid; begin
  select * into f from fixture;
  perform sevenbam_private.queue_availability();
  if exists(select from public.notification_outbox where kind='availability') then raise exception 'Too early'; end if;
  update public.league_reminders set hours_before=48 where league_id=f.league;
  perform sevenbam_private.queue_availability();
  perform sevenbam_private.queue_availability();
  select id into strict sub_notice from public.notification_outbox where kind='availability' and recipient_id=f.sub;
  if not exists(select from public.pending_availability(sub_notice) where reminder_role='substitute')
    then raise exception 'Missing sub reminder'; end if;
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup,'available');
  if exists(select from public.pending_availability(sub_notice)) then raise exception 'Available sub reminded'; end if;
  perform public.change_sub_pool(f.meetup,'unavailable');
  if exists(select from public.pending_availability(sub_notice)) then raise exception 'Unavailable sub reminded'; end if;
  perform sevenbam_private.queue_availability();
  select id into strict notice from public.notification_outbox where kind='availability';
  if not exists(select from public.pending_availability(notice) where notification->>'recipient_email' like 'All roles.%' and reminder_role='regular')
    then raise exception 'Wrong recipient'; end if;
  update public.league_sessions set date_time=now()+interval '1 hour' where id=f.meetup;
  if exists(select from public.pending_availability(notice)) then raise exception 'Too late'; end if;
  update public.league_sessions set date_time=now()+interval '36 hours' where id=f.meetup;
  update public.notification_settings set game_is_on=false where profile_id=f.overlap;
  if exists(select from public.pending_availability(notice)) then raise exception 'Opt-out ignored'; end if;
  update public.notification_settings set game_is_on=true where profile_id=f.overlap;
  update public.league_reminders set hours_before=0 where league_id=f.league;
  if exists(select from public.pending_availability(notice)) then raise exception 'Disabled league'; end if;
  update public.league_reminders set hours_before=48 where league_id=f.league;
  update public.league_sessions set canceled_at=now() where id=f.meetup;
  if exists(select from public.pending_availability(notice)) then raise exception 'Canceled meetup'; end if;
  update public.league_sessions set canceled_at=null where id=f.meetup;
  if not exists(select from public.pending_availability(notice)) then raise exception 'Missing eligible reminder'; end if;
  begin
    perform pg_temp.act_as(f.overlap);
    perform public.set_session_attendance(f.meetup,'in');
    if exists(select from public.pending_availability(notice)) then raise exception 'Late RSVP ignored'; end if;
    perform sevenbam_private.queue_availability();
    if exists(select from public.notification_outbox where id=notice) then raise exception 'Stale reminder left queued'; end if;
    raise exception sqlstate 'Z0001';
  exception when sqlstate 'Z0001' then null; end;
  begin
    perform pg_temp.act_as(f.org);
    pair:=public.create_shared_registration(f.season,f.org,f.overlap);
    if not exists(select from public.pending_availability(notice) where reminder_role='shared')
      then raise exception 'Shared player not reminded'; end if;
    update public.notification_settings set game_is_on=true where profile_id=f.org;
    perform sevenbam_private.queue_availability();
    if (select count(*) from sevenbam_private.due_availability where session_id=f.meetup and reminder_role='shared')<>2
      then raise exception 'Both partners should get separate reminders'; end if;
    perform pg_temp.act_as(f.overlap);
    perform public.set_shared_registration_attendance(pair,f.meetup,'first');
    if exists(select from sevenbam_private.due_availability where session_id=f.meetup and reminder_role='shared')
      then raise exception 'Accepting default should suppress both reminders'; end if;
    if not exists(select from public.shared_registration_schedule where registration_id=pair and answered and primary_player=f.org)
      then raise exception 'Confirmation lost'; end if;
    raise exception sqlstate 'Z0001';
  exception when sqlstate 'Z0001' then null; end;
  update public.notification_outbox set sent_at=now() where id=notice;
  perform sevenbam_private.queue_availability();
  if exists(select from public.notification_outbox where kind='availability' and sent_at is null)
    then raise exception 'Repeated after delivery'; end if;
end $$;
rollback;
