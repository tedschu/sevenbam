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
  select pg_temp.mk_user('Organizer') org, pg_temp.mk_user('Remove me') victim,
  pg_temp.mk_user('Keep me') member, pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() season,
  gen_random_uuid() meetup, gen_random_uuid() past;
grant select on fixture to authenticated;
insert into public.leagues(id,name,created_by,invite_token)
  select league,'Test Club',org,'test-club-invite' from fixture;
insert into public.league_members(league_id,profile_id)
  select league,unnest(array[victim,member]) from fixture;
insert into public.seasons(id,league_id,name) select season,league,'New Season' from fixture;
insert into public.league_sessions(id,season_id,sequence,date_time,location)
  select meetup,season,1,now()+interval '7 days','Hall' from fixture
  union all select past,season,2,now()-interval '2 days','Hall' from fixture;

do $$
declare f fixture%rowtype; t uuid;
begin
  select * into strict f from fixture;
  if (select count_substitutes from public.seasons where id=f.season) then
    raise exception 'New season should exclude substitute scores';
  end if;
  perform pg_temp.act_as(f.org);
  perform public.draw_league_session(f.meetup);
  perform public.draw_league_session(f.past);
  select id into t from public.matches where session_id=f.past limit 1;
  perform public.enter_match_scores(t, (select jsonb_agg(jsonb_build_object('player_id',player_id,'score',20))
      from public.match_players where match_id=t));
  update public.matches set host_id=f.victim where session_id=f.meetup;
end $$;

set local role authenticated;
do $$
declare f fixture%rowtype; n int;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.outsider);
  if public.preview_league_invite('test-club-invite') <> 'Test Club' then raise exception 'Preview failed'; end if;
  if exists(select from public.league_members where league_id=f.league) then raise exception 'Preview granted access'; end if;
  begin
    perform public.preview_league_invite('invalid');
    raise exception 'Invalid invitation accepted';
  exception when raise_exception then
    if sqlerrm not like 'That invite link is not valid.%' then raise; end if;
  end;
  begin
    perform public.remove_league_member(f.league,f.victim);
    raise exception 'Outsider removed member';
  exception when raise_exception then
    if sqlerrm not like 'Only organizers%' then raise; end if;
  end;
  perform pg_temp.act_as(f.member);
  begin
    perform public.remove_league_member(f.league,f.victim);
    raise exception 'Member removed another member';
  exception when raise_exception then
    if sqlerrm not like 'Only organizers%' then raise; end if;
  end;
  perform pg_temp.act_as(f.org);
  begin
    perform public.remove_league_member(f.league,f.org);
    raise exception 'Organizer removed';
  exception when raise_exception then
    if sqlerrm not like 'Make this organizer%' then raise; end if;
  end;

  n:=public.remove_league_member(f.league,f.victim);
  if n<>1 or exists(select from public.league_members where league_id=f.league and profile_id=f.victim)
    or exists(select from public.match_players mp join public.matches m on m.id=mp.match_id
        where m.session_id=f.meetup and mp.player_id=f.victim)
    or exists(select from public.matches where session_id=f.meetup and host_id=f.victim)
    then raise exception 'Upcoming seat or membership survived removal'; end if;
  if not exists(select from public.season_standings where season_id=f.season and player_id=f.victim and total_points=20)
    then raise exception 'Historical score lost'; end if;
  perform public.draw_league_session(f.meetup);
  if exists(select from public.match_players mp join public.matches m on m.id=mp.match_id
        where m.session_id=f.meetup and mp.player_id=f.victim)
    then raise exception 'Removed player redrawn'; end if;
  if (select going from public.session_attendance_summary where session_id=f.meetup)<>2 then
    raise exception 'Removed player still counted'; end if;
  perform public.reset_league_invite(f.league);
  begin
    perform public.preview_league_invite('test-club-invite');
    raise exception 'Rotated token still previews';
  exception when raise_exception then
    if sqlerrm not like 'That invite link is not valid.%' then raise; end if;
  end;
end $$;
reset role;
rollback;
