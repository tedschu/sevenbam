-- Regression: access is enforced by database roles, not by client filters.
-- No production data; every fixture is rolled back.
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

create temp table privacy_fixture (
  league_id uuid, session_id uuid, organizer uuid, member_id uuid,
  table_id uuid, other_table uuid, substitute uuid, outsider uuid,
  admin_id uuid, pickup uuid, old_token text
);

do $$
declare
  v_org uuid := pg_temp.mk_user('Organizer');
  v_sub uuid := pg_temp.mk_user('Substitute');
  v_out uuid := pg_temp.mk_user('Outsider');
  v_admin uuid := pg_temp.mk_user('Support admin');
  v_league uuid; v_season uuid; v_session uuid; v_table uuid;
  v_member uuid; v_other uuid; v_pickup uuid; v_token text;
begin
  insert into public.leagues (name, created_by) values ('Secret club', v_org)
    returning id, invite_token into v_league, v_token;
  for i in 1..5 loop
    insert into public.league_members (league_id, profile_id, role)
      values (v_league, pg_temp.mk_user('Member ' || i), 'member');
  end loop;
  insert into public.seasons (league_id, name) values (v_league, 'Season 1') returning id into v_season;
  insert into public.league_sessions (season_id, sequence, date_time, location, location_detail, latitude, longitude)
    values (v_season, 1, now() + interval '7 days', 'Private home', '123 Secret Street', 41.88, -88.30)
    returning id into v_session;
  perform pg_temp.act_as(v_org);
  perform public.draw_league_session(v_session);
  select id, host_id into v_table, v_member from public.matches
    where session_id = v_session and host_id <> v_org and status = 'open' limit 1;
  select id into v_other from public.matches where session_id = v_session and id <> v_table limit 1;
  if v_table is null or v_other is null then raise exception 'Expected two tables with a member host'; end if;
  insert into public.matches(host_id, date_time, location)
    values (v_org, now() + interval '7 days', 'Public pickup') returning id into v_pickup;
  insert into public.app_admins(profile_id) values (v_admin);
  insert into privacy_fixture values(v_league, v_session, v_org, v_member, v_table, v_other, v_sub, v_out, v_admin, v_pickup, v_token);
end $$;

grant select on privacy_fixture to authenticated, anon;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', outsider)::text, true) from privacy_fixture;

do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if exists (select 1 from public.matches where id in (f.table_id, f.other_table))
     or exists (select 1 from public.match_players where match_id in (f.table_id, f.other_table))
     or exists (select id from public.leagues where id = f.league_id)
     or exists (select 1 from public.league_members where league_id = f.league_id)
     or exists (select 1 from public.league_sessions where id = f.session_id)
     or exists (select 1 from public.public_substitute_openings() where match_id = f.table_id)
     or exists (select 1 from public.match_host_contact(f.table_id))
     or public.league_invite_token(f.league_id) is not null then
    raise exception 'Unpublished private data leaked to an outsider';
  end if;
  if not exists (select 1 from public.matches where id = f.pickup) then
    raise exception 'Pickup matches must still be discoverable';
  end if;
  begin perform public.join_substitute_match(f.table_id);
  exception when others then denied := true; end;
  if not denied then raise exception 'Outsider claimed unpublished seat'; end if;
  -- Normal pickup may still be joined with the original API.
  insert into public.match_players(match_id, player_id) values (f.pickup, f.outsider);
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', member_id)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if (select count(*) from public.matches where id in (f.table_id, f.other_table)) <> 2
     or not exists (select 1 from public.match_players where match_id = f.other_table)
     or not exists (select 1 from public.league_members where league_id = f.league_id) then
    raise exception 'League member lost access to league data';
  end if;
  if public.league_invite_token(f.league_id) is not null
     or exists (select 1 from public.match_player_contacts(f.table_id))
     or exists (select 1 from public.league_member_contacts(f.league_id)) then
    raise exception 'Member gained organizer credentials or contact list';
  end if;
  -- The column itself stays readable to members until 1.0.2 is retired. See
  -- installed_app_compatibility.test.sql.
  begin perform public.publish_session_subs(f.session_id, 'Geneva, IL');
  exception when others then denied := true; end;
  if not denied then raise exception 'Member published substitute openings'; end if;
  denied := false;
  begin perform public.reset_league_invite(f.league_id);
  exception when others then denied := true; end;
  if not denied then raise exception 'Member reset invite'; end if;
  if not exists (select 1 from public.match_host_contact(f.table_id) where name = 'Organizer') then
    raise exception 'Generated table contact must be the organizer';
  end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', organizer)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; n integer; new_token text;
begin
  select * into f from privacy_fixture;
  if public.league_invite_token(f.league_id) is distinct from f.old_token then
    raise exception 'Organizer cannot recover invite';
  end if;
  new_token := public.reset_league_invite(f.league_id);
  if new_token = f.old_token
     or public.league_invite_token(f.league_id) is distinct from new_token then
    raise exception 'Reset did not rotate invite';
  end if;
  n := public.publish_session_subs(f.session_id, 'Geneva, IL');
  if n < 1 then raise exception 'Organizer did not publish openings'; end if;
  if not exists (select 1 from public.match_player_contacts(f.table_id)) then
    raise exception 'Organizer lost table contact access';
  end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', substitute)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; listing jsonb; denied boolean := false;
begin
  select * into f from privacy_fixture;
  select to_jsonb(o) into listing from public.public_substitute_openings() o where match_id = f.table_id;
  if listing is null or listing->>'location_preview' <> 'Geneva, IL' or (listing->>'seats_left')::integer < 1
    or listing ?| array['host_id','league_id','session_id','location','location_detail','latitude','longitude','players','notes'] then
    raise exception 'Opening is missing or exposes private details: %', listing;
  end if;
  if exists (select 1 from public.matches where id = f.table_id)
    or exists (select 1 from public.match_players where match_id = f.table_id)
    or exists (select 1 from public.match_host_contact(f.table_id)) then
    raise exception 'Publication exposed the actual match, roster or contact';
  end if;
  begin insert into public.match_players(match_id, player_id) values (f.table_id, f.substitute);
    exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'Direct outside insert bypassed substitute RPC'; end if;
  perform public.join_substitute_match(f.table_id);
  if not exists (select 1 from public.matches where id = f.table_id and location_detail = '123 Secret Street')
    or not exists (select 1 from public.match_players where match_id = f.table_id and player_id = f.member_id)
    or not exists (select 1 from public.match_host_contact(f.table_id) where name = 'Organizer') then
    raise exception 'Seated substitute cannot see their table details or organizer contact';
  end if;
  if exists (select 1 from public.matches where id = f.other_table)
     or exists (select 1 from public.match_players where match_id = f.other_table)
     or exists (select 1 from public.league_members where league_id = f.league_id)
     or exists (select 1 from public.league_sessions where id = f.session_id)
     or exists (select 1 from public.public_substitute_openings() where match_id = f.other_table)
     or exists (select 1 from public.match_player_contacts(f.table_id))
     or public.league_invite_token(f.league_id) is not null then
    raise exception 'Seat granted access beyond the assigned table';
  end if;
  denied := false;
  begin perform public.join_substitute_match(f.other_table);
  exception when others then denied := true; end;
  if not denied then raise exception 'Substitute claimed a second seat'; end if;
end $$;

-- An outside substitute has no attendance record. Leaving the table directly is
-- the only way to release the seat, so the app must keep offering it.
savepoint outside_release;
do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if exists (select 1 from public.session_attendance_summary where session_id = f.session_id) then
    raise exception 'Outside substitute can read league attendance';
  end if;
  begin perform public.set_session_attendance(f.session_id, 'out');
  exception when others then denied := true; end;
  if not denied then raise exception 'Outside substitute answered for the league'; end if;
  delete from public.match_players where match_id = f.table_id and player_id = f.substitute;
  if not found then raise exception 'Outside substitute cannot release their seat'; end if;
  if not exists (select 1 from public.public_substitute_openings() where match_id = f.table_id) then
    raise exception 'Released seat did not reopen';
  end if;
end $$;
rollback to outside_release;

select set_config('request.jwt.claims', jsonb_build_object('sub', admin_id)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype;
begin
  select * into f from privacy_fixture;
  if not exists (select 1 from public.matches where id = f.other_table)
    or not exists (select 1 from public.league_members where league_id = f.league_id) then
    raise exception 'Support viewer lost read-only access';
  end if;
  if public.league_invite_token(f.league_id) is not null
     or exists (select 1 from public.match_player_contacts(f.table_id))
     or exists (select 1 from public.match_host_contact(f.table_id)) then
    raise exception 'Support viewer gained invitation or personal contacts';
  end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', organizer)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype;
begin
  select * into f from privacy_fixture;
  perform public.open_session_to_subs(f.session_id, false);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', outsider)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if exists (select 1 from public.public_substitute_openings() where match_id in (f.table_id, f.other_table)) then
    raise exception 'Stopped recruitment still listed';
  end if;
  begin perform public.join_substitute_match(f.other_table);
  exception when others then denied := true; end;
  if not denied then raise exception 'Stale listing still admits outsider'; end if;
  denied := false;
  begin perform public.join_league_with_token(f.old_token);
  exception when others then denied := true; end;
  if not denied then raise exception 'Old reset invitation still works'; end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', substitute)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype;
begin
  select * into f from privacy_fixture;
  if not exists (select 1 from public.matches where id = f.table_id) then raise exception 'Stopping recruitment removed a seated sub'; end if;
  delete from public.match_players where match_id = f.table_id and player_id = f.substitute;
  if exists (select 1 from public.matches where id = f.table_id) then raise exception 'Departed sub retains access'; end if;
end $$;

-- Updating the actual venue clears the organizer-entered public area; the
-- substitute projection must never fall back to the new private address.
select set_config('request.jwt.claims', jsonb_build_object('sub', organizer)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; pickup_id uuid; new_league uuid;
begin
  select * into f from privacy_fixture;
  perform public.publish_session_subs(f.session_id, 'Geneva, IL');
  perform public.update_league_session(
    f.session_id, now() + interval '8 days', 'New private venue',
    '456 Hidden Street', 41.9, -88.31, 'America/Chicago'
  );
  if (select sub_location_preview from public.league_sessions where id = f.session_id) is not null then
    raise exception 'Stale location preview retained after venue change';
  end if;
  -- Existing authenticated INSERT ... RETURNING flows must still work.
  insert into public.matches(host_id, date_time, location)
    values (f.organizer, now() + interval '1 day', 'Another pickup') returning id into pickup_id;
  insert into public.leagues(name, created_by) values ('Another league', f.organizer) returning id into new_league;
  if pickup_id is null or new_league is null then raise exception 'Creation returning ID broke'; end if;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', outsider)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype;
begin
  select * into f from privacy_fixture;
  if not exists (select 1 from public.public_substitute_openings() where match_id = f.other_table and location_preview is null) then
    raise exception 'Venue change did not redact the public preview';
  end if;
  if exists (select 1 from public.matches where id = f.other_table) then raise exception 'New private venue leaked'; end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', organizer)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype;
begin
  select * into f from privacy_fixture;
  perform public.cancel_league_session(f.session_id);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', outsider)::text, true) from privacy_fixture;
do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if exists (select 1 from public.public_substitute_openings() where match_id in (f.table_id, f.other_table)) then
    raise exception 'Canceled meetup remains published';
  end if;
  begin perform public.join_substitute_match(f.table_id);
  exception when others then denied := true; end;
  if not denied then raise exception 'Canceled meetup accepted a substitute'; end if;
end $$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
declare f privacy_fixture%rowtype; denied boolean := false;
begin
  select * into f from privacy_fixture;
  if exists (select 1 from public.matches where id = f.table_id)
     or exists (select 1 from public.match_players where match_id = f.table_id) then
    raise exception 'Anonymous read of private table';
  end if;
  begin perform public.public_substitute_openings();
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'Anonymous can query browse openings'; end if;
end $$;
reset role;
-- A host can open one tagged pickup without publishing the league or its tables.
do $$
declare
  host uuid := pg_temp.mk_user('Pickup host');
  member_id uuid := pg_temp.mk_user('Pickup member');
  guest uuid := pg_temp.mk_user('Pickup guest');
  club uuid; game uuid;
begin
  insert into public.leagues(name,created_by) values('Private club',host) returning id into club;
  insert into public.league_members(league_id,profile_id,role) values(club,member_id,'member');
  perform pg_temp.act_as(host);
  set local role authenticated;
  insert into public.matches(host_id,league_id,date_time,location)
    values(host,club,now()+interval '3 days','Cafe') returning id into game;
  perform pg_temp.act_as(member_id);
  if not exists(select from public.matches where id=game) then raise exception 'Member cannot see pickup'; end if;
  insert into public.match_players(match_id,player_id) values(game,member_id);
  perform pg_temp.act_as(guest);
  if exists(select from public.matches where id=game) or public.can_read_match(game)
    then raise exception 'Private pickup leaked'; end if;
  begin
    insert into public.match_players(match_id,player_id) values(game,guest);
    raise exception 'Private pickup accepted guest';
  exception when insufficient_privilege then null; end;
  perform pg_temp.act_as(host);
  update public.matches set open_to_guests=true where id=game;
  perform pg_temp.act_as(guest);
  if not exists(select from public.matches where id=game)
    or (select count(*) from public.match_players where match_id=game)<>2
    or exists(select from public.leagues where id=club)
    then raise exception 'Wrong guest visibility'; end if;
  insert into public.match_players(match_id,player_id) values(game,guest);
  if public.is_league_member(club) then raise exception 'Guest gained membership'; end if;
  reset role;
  begin
    update public.matches set open_to_guests=true where session_id is not null;
    if found then raise exception 'Scheduled table opened as pickup'; end if;
  exception when check_violation then null; end;
end $$;
rollback;
