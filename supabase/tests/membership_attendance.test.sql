-- Membership, attendance and automatic seating under authenticated RLS.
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
  summary public.session_attendance_summary%rowtype;
  seats uuid[];
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  select * into strict summary from public.session_attendance_summary where session_id = f.meetup;
  if summary.going <> 5 or summary.expected_tables <> 2 or not summary.is_regular then
    raise exception 'New members and founders should default to attending';
  end if;
  perform public.draw_league_session(f.meetup);
  perform pg_temp.act_as(f.sub);
  perform public.set_session_attendance(f.meetup, 'in');
  perform pg_temp.act_as(f.away);
  perform public.set_session_attendance(f.meetup, 'out');

  perform pg_temp.act_as(f.org);
  update public.league_members set is_regular = false where league_id = f.league and profile_id = f.org;
  update public.league_members set is_regular = false, is_substitute = true
    where league_id = f.league and profile_id = f.sub;
  update public.league_members set role = 'organizer', is_substitute = true
    where league_id = f.league and profile_id = f.overlap;

  select * into strict summary from public.session_attendance_summary where session_id = f.meetup;
  if summary.is_regular or summary.roster <> 3 or summary.going <> 2 or summary.not_going <> 1
    or summary.expected_tables <> 1 or summary.confirmed <> 0 or summary.no_answer <> 2 then
    raise exception 'Unexpected regular attendance %', summary;
  end if;
  perform public.draw_league_session(f.meetup);
  select array_agg(mp.player_id) into seats from public.matches m
    join public.match_players mp on mp.match_id = m.id where m.session_id = f.meetup;
  if cardinality(seats) is distinct from 2 or not seats @> array[f.player, f.overlap] then
    raise exception 'Unexpected seats %', seats;
  end if;

  perform pg_temp.act_as(f.sub);
  update public.league_members set is_regular = true where league_id = f.league and profile_id = f.sub;
  if found then raise exception 'Member changed their own participation'; end if;
  begin
    perform public.set_session_attendance(f.meetup, 'in');
    raise exception 'Pool-only member confirmed';
  exception when raise_exception then
    if sqlerrm <> 'Only regular players can confirm attendance.' then raise; end if;
  end;

  begin
    perform public.set_session_attendance(f.meetup, 'out');
    raise exception 'Unseated pool member created a dropout';
  exception when raise_exception then
    if sqlerrm not like 'Only regular players or seated substitutes%' then raise; end if;
  end;

  perform pg_temp.act_as(f.org);
  begin
    update public.league_members set is_regular = false where league_id = f.league and profile_id = f.player;
    raise exception 'Roleless member allowed';
  exception when check_violation then null;
  end;
  update public.league_members set is_regular = false, is_substitute = true where league_id = f.league;
  select * into strict summary from public.session_attendance_summary where session_id = f.meetup;
  if summary.roster <> 0 or summary.going <> 0 or summary.expected_tables <> 0 or summary.no_answer <> 0 then
    raise exception 'Expected empty regular roster';
  end if;
  begin
    perform public.draw_league_session(f.meetup);
    raise exception 'Drew without regulars';
  exception when raise_exception then
    if sqlerrm <> 'Add a regular player before drawing tables.' then raise; end if;
  end;
end $$;
reset role;
rollback;
