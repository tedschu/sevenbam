-- Regression: an organizer owns a meetup's schedule, not the randomly assigned
-- table host. Run against an isolated, fully migrated Supabase database.
-- Fixtures and all mutations roll back.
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

-- A league of `p_member_count`, one meetup, already in the past so the app would
-- be offering the scores button. Returns the session id.
create function pg_temp.mk_league(p_member_count integer) returns uuid
language plpgsql as $$
declare
  v_league uuid;
  v_season uuid;
  v_session uuid;
  v_profile uuid;
  i integer;
begin
  v_profile := pg_temp.mk_user('Organizer');

  insert into public.leagues (name, created_by) values ('Test League', v_profile)
  returning id into v_league;

  for i in 2..p_member_count loop
    v_profile := pg_temp.mk_user('Member ' || i);
    insert into public.league_members (league_id, profile_id, role)
    values (v_league, v_profile, 'member');
  end loop;

  insert into public.seasons (league_id, name) values (v_league, 'Season 1')
  returning id into v_season;

  insert into public.league_sessions (season_id, sequence, date_time, location)
  values (v_season, 1, now() - interval '2 hours', 'The Beer Cellar')
  returning id into v_session;

  return v_session;
end $$;

create function pg_temp.organizer_of(p_session uuid) returns uuid
language sql as $$
  select lm.profile_id
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  join public.league_members lm on lm.league_id = s.league_id and lm.role = 'organizer'
  where ls.id = p_session
  limit 1;
$$;

create function pg_temp.tables_of(p_session uuid) returns setof uuid
language sql as $$
  select id from public.matches where session_id = p_session order by table_number;
$$;


create temp table meetup_fixture (
  session_id uuid, organizer uuid, table_host uuid, unplayed uuid, played uuid,
  substitute uuid, pickup uuid, original_date timestamptz
);

do $$
declare
  v_session uuid := pg_temp.mk_league(12);
  v_org uuid;
  v_table uuid;
  v_other uuid;
  v_host uuid;
  v_sub uuid := pg_temp.mk_user('Substitute');
  v_pickup uuid;
  v_date timestamptz := now() + interval '7 days';
  v_card jsonb;
begin
  v_org := pg_temp.organizer_of(v_session);
  update public.league_sessions set date_time = v_date where id = v_session;
  perform pg_temp.act_as(v_org);
  perform public.draw_league_session(v_session);
  select id, host_id into v_table, v_host from public.matches
    where session_id = v_session and host_id <> v_org limit 1;
  select id into v_other from public.matches where session_id = v_session and id <> v_table limit 1;
  if v_table is null or v_other is null then raise exception 'Expected two tables'; end if;
  -- One completed table must preserve its historical venue and scores.
  select jsonb_agg(jsonb_build_object('player_id', player_id, 'score', 10))
    into v_card from public.match_players where match_id = v_other;
  update public.matches set date_time=now() - interval '1 hour' where id=v_other;
  perform public.enter_match_scores(v_other, v_card);
  -- A seated outside substitute receives the organizer's change notice.
  delete from public.match_players where match_id = v_table and player_id = (
    select player_id from public.match_players where match_id = v_table and player_id <> v_host limit 1
  );
  perform public.open_session_to_subs(v_session, true);
  insert into public.match_players(match_id, player_id) values (v_table, v_sub);
  insert into public.matches(host_id, date_time, location)
    values (v_host, v_date, 'Pick-up venue') returning id into v_pickup;
  insert into meetup_fixture values (v_session, v_org, v_host, v_table, v_other, v_sub, v_pickup, now() - interval '1 hour');
end $$;

grant select on meetup_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', table_host)::text, true) from meetup_fixture;

do $$
declare
  f meetup_fixture%rowtype;
  n integer;
begin
  select * into f from meetup_fixture;
  update public.matches set location = 'Wrong venue' where id = f.unplayed;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'Table host independently moved league table'; end if;
  update public.matches set status = 'canceled' where id = f.unplayed;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'Table host independently canceled league table'; end if;
  delete from public.matches where id = f.unplayed;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'Table host deleted league table'; end if;
  begin
    perform public.cancel_league_session(f.session_id);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm not like 'Only an organizer%' then raise; end if;
  end;
  begin
    perform public.update_league_session(f.session_id, now(), 'Wrong venue', null, null, null, null);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm not like 'Only an organizer%' then raise; end if;
  end;
  if exists(select 1 from public.meetup_recipient_contacts(f.session_id)) then
    raise exception 'Non-organizer obtained notification recipients';
  end if;
  update public.matches set location = 'New pick-up venue' where id = f.pickup;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Pick-up editing regressed'; end if;
  delete from public.matches where id = f.pickup;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Pick-up deletion regressed'; end if;
  raise notice 'PASS: only organizer controls league meetup; ordinary matches remain editable';
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', organizer)::text, true) from meetup_fixture;

do $$
declare
  f meetup_fixture%rowtype;
  n integer;
  v_date timestamptz := now() + interval '9 days';
begin
  select * into f from meetup_fixture;
  n := public.update_league_session(f.session_id, v_date, 'Updated venue', 'New address',
    41.88, -88.30, 'America/Chicago');
  if n <> 2 then raise exception 'Expected two unplayed tables to move, got %', n; end if;
  if not exists(select 1 from public.matches where id = f.unplayed
    and location = 'Updated venue' and date_time = v_date and location_detail = 'New address'
    and latitude = 41.88 and longitude = -88.30 and time_zone = 'America/Chicago') then
    raise exception 'Table schedule did not synchronize';
  end if;
  if exists(select 1 from public.matches where session_id = f.session_id
    and status in ('open', 'full') and (location <> 'Updated venue' or date_time <> v_date)) then
    raise exception 'An unplayed table retained old schedule';
  end if;
  if not exists(select 1 from public.league_sessions where id = f.session_id
    and date_time = v_date and location = 'Updated venue') then raise exception 'Meetup did not update'; end if;
  if not exists(select 1 from public.matches where id = f.played
    and date_time = f.original_date and location = 'The Beer Cellar' and status = 'completed') then
    raise exception 'Historical table changed';
  end if;
  if not exists(select 1 from public.match_players where match_id = f.unplayed and player_id = f.substitute) then
    raise exception 'Rescheduling removed a substitute';
  end if;
  if not exists(select 1 from public.meetup_recipient_contacts(f.session_id) where name = 'Substitute') then
    raise exception 'Substitute missing from notice recipients';
  end if;
  if public.cancel_league_session(f.session_id) <> 2 then raise exception 'Wrong canceled table count'; end if;
  if public.cancel_league_session(f.session_id) <> 0 then raise exception 'Cancel not idempotent'; end if;
  if not exists(select 1 from public.league_sessions where id = f.session_id and canceled_at is not null) then
    raise exception 'Meetup not marked canceled';
  end if;
  if not exists(select 1 from public.matches where id = f.unplayed and status = 'canceled' and not needs_sub) then
    raise exception 'Canceled table remains open';
  end if;
  if exists(select 1 from public.matches where session_id = f.session_id and status in ('open', 'full')) then
    raise exception 'An unplayed table remained open';
  end if;
  if not exists(select 1 from public.match_players where match_id = f.unplayed and player_id = f.substitute) then
    raise exception 'Cancel erased seating';
  end if;
  if not exists(select 1 from public.matches where id = f.played and status = 'completed') or
     (select count(*) from public.match_players where match_id = f.played and score = 10) <> 4 then
    raise exception 'Cancel lost completed scores';
  end if;
  begin
    perform public.draw_league_session(f.session_id);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm <> 'Session not found.' then raise; end if;
  end;
  begin
    perform public.update_league_session(f.session_id, now(), 'Wrong venue', null, null, null, null);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm <> 'That meetup no longer exists.' then raise; end if;
  end;
  begin
    perform public.remove_empty_league_session(f.session_id);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm not like 'Only an organizer%' then raise; end if;
  end;
  begin
    perform public.open_session_to_subs(f.session_id, true);
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm <> 'That meetup no longer exists.' then raise; end if;
  end;
  begin
    perform public.set_session_attendance(f.session_id, 'out');
    raise exception 'Unexpected success';
  exception when others then
    if sqlerrm <> 'That meetup no longer exists.' then raise; end if;
  end;
  raise notice 'PASS: organizer reschedules and cancels unplayed tables, preserves completed scores and blocks redraw';
end $$;

reset role;
rollback;
