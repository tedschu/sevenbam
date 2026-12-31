-- Only the organizer can draft a reminder to unanswered players.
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
do $$ declare f fixture%rowtype; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.player);
  if exists(select from public.availability_reminder_contacts(f.meetup)) then
    raise exception 'Member read reminder contacts'; end if;
  perform public.set_session_attendance(f.meetup,'in');
  perform pg_temp.act_as(f.away);
  perform public.set_session_attendance(f.meetup,'out');
  perform pg_temp.act_as(f.org);
  if (select count(*) from public.availability_reminder_contacts(f.meetup))<>2 then
    raise exception 'Incorrect unanswered list'; end if;
  perform public.create_shared_registration(f.season,f.sub,f.overlap);
  if exists(select from public.availability_reminder_contacts(f.meetup)) then
    raise exception 'Included shared pair in regular draft'; end if;
end $$;
rollback;
