-- Who may record a card, and what the standings say about it afterwards.
--
-- Runs against the local stack:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f supabase/tests/league_scoring.test.sql
--
-- One transaction, rolled back at the end; each scenario a DO block that raises on
-- the first thing that is not true. Fixtures are duplicated from the other test
-- files on purpose — see the note at the top of match_notices.test.sql.

\set ON_ERROR_STOP on
\timing off

begin;

-- Fixtures -------------------------------------------------------------------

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

  insert into public.seasons (league_id, name, count_substitutes) values (v_league, 'Season 1', true)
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

-- A complete card for one table, every seat a different number so a mixed-up
-- write shows up as the wrong person's total rather than as nothing at all.
create function pg_temp.card(p_match uuid, p_from integer) returns jsonb
language sql as $$
  select jsonb_agg(jsonb_build_object(
    'match_id', p_match,
    'player_id', seat.player_id,
    'score', p_from + seat.n))
  from (
    select mp.player_id, (row_number() over (order by mp.player_id))::int * 10 as n
    from public.match_players mp where mp.match_id = p_match
  ) seat;
$$;

-- The same, with `match_id` stripped — the shape enter_match_scores takes.
create function pg_temp.plain_card(p_match uuid, p_from integer) returns jsonb
language sql as $$
  select jsonb_agg(entry - 'match_id')
  from jsonb_array_elements(pg_temp.card(p_match, p_from)) as entry;
$$;

create function pg_temp.drawn(p_session uuid) returns void
language plpgsql as $$
begin
  perform pg_temp.act_as(pg_temp.organizer_of(p_session));
  perform public.draw_league_session(p_session);
end $$;

-- Shared registrations: approval, effective attendance, draw, fractional scoring, isolation.
do $$
declare
 a uuid:=pg_temp.mk_league(9); org uuid:=pg_temp.organizer_of(a); season uuid; league uuid; first_id uuid; second_id uuid; other_id uuid; registration uuid; b uuid; t uuid;
begin
 select season_id into season from public.league_sessions where id=a;
 select league_id into league from public.seasons where id=season;
 select profile_id into first_id from public.league_members where league_id=league and profile_id<>org order by profile_id limit 1;
 select profile_id into second_id from public.league_members where league_id=league and profile_id<>org and profile_id<>first_id order by profile_id limit 1;
 select profile_id into other_id from public.league_members where league_id=league and profile_id not in(org,first_id,second_id) limit 1;
 update public.league_sessions set date_time=now()+interval '1 day' where id=a;
 insert into public.league_sessions(season_id,sequence,date_time,location) values(season,2,now()+interval '8 days','Test') returning id into b;
 perform pg_temp.act_as(first_id);
 perform public.set_session_attendance(b,'out');
 begin perform public.create_shared_registration(season,first_id,second_id); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 perform pg_temp.act_as(org);
 registration:=public.create_shared_registration(season,first_id,second_id);
 begin perform public.create_shared_registration(season,first_id,other_id); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 if sevenbam_private.can_claim_as_regular(b,first_id) then raise exception 'Old decline bypassed shared registration'; end if;
 if (select going from public.session_attendance_summary where session_id=a)<>8 then raise exception 'default shared attendance must be eight seats'; end if;
 if (select primary_player from public.shared_registration_schedule where registration_id=registration and session_id=b)<>second_id then raise exception 'alternate default'; end if;
 if (select confirmed from public.session_attendance_summary where session_id=a)<>0 then raise exception 'Alternation is not confirmation'; end if;
 perform public.set_shared_registration_attendance(registration,a,'first');
 if (select confirmed from public.session_attendance_summary where session_id=a)<>1 then raise exception 'Confirming default did not count'; end if;
 perform pg_temp.act_as(other_id);
 begin perform public.set_shared_registration_attendance(registration,b,'both'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 perform pg_temp.act_as(first_id);
 perform public.set_shared_registration_attendance(registration,b,'both');
 if (select going from public.session_attendance_summary where session_id=b)<>8 then raise exception 'pending second seat must not count'; end if;
 begin perform public.set_shared_registration_attendance(registration,b,'approve'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 begin perform public.set_session_attendance(b,'in'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 perform pg_temp.act_as(org);
 perform public.set_shared_registration_attendance(registration,b,'approve');
 if (select going from public.session_attendance_summary where session_id=b)<>9 then raise exception 'approved second seat must count'; end if;
 perform public.draw_session_with_rule(a,'balanced');
 perform public.draw_session_with_rule(b,'balanced');
 if (select count(*) from public.match_players mp join public.matches m on m.id=mp.match_id where m.session_id=a and mp.player_id in(first_id,second_id))<>1 then raise exception 'one partner on first date'; end if;
 if (select count(*) from public.match_players mp join public.matches m on m.id=mp.match_id where m.session_id=b and mp.player_id in(first_id,second_id))<>2 then raise exception 'two partners on second date'; end if;
 if exists(select from public.match_players mp join public.matches m on m.id=mp.match_id where m.session_id=b and mp.player_id=first_id and mp.substitute_seat) then raise exception 'Approved shared seat treated as substitute'; end if;
 perform public.open_session_to_subs(b,true);
 perform public.set_shared_registration_attendance(registration,b,'neither');
 if (select count(distinct subject_id) from public.notification_outbox where session_id=b and kind='dropout' and recipient_id=org and subject_id in(first_id,second_id))<>2 then raise exception 'Organizer missed a release'; end if;
 if not exists(select from public.notification_outbox where session_id=b and kind='dropout' and recipient_id<>org and subject_id in(first_id,second_id)) then raise exception 'No tablemate received a release'; end if;
 if not exists(select from public.matches where session_id=b and needs_sub and status='open' and (select count(*) from public.match_players where match_id=matches.id)<3) then raise exception 'Published table did not reopen'; end if;
 perform public.open_session_to_subs(b,false);
 if exists(select from public.match_players mp join public.matches m on m.id=mp.match_id where m.session_id=b and mp.player_id in(first_id,second_id)) then raise exception 'both seats released'; end if;
 perform public.set_shared_registration_attendance(registration,b,'both');
 perform public.draw_session_with_rule(b,'balanced');
 update public.league_sessions set date_time=now()-interval '1 day' where id in(a,b);
 update public.matches set date_time=now()-interval '1 day' where session_id in(a,b);
 for t in select id from public.matches where session_id in(a,b) loop
   perform public.enter_match_scores(t,(select jsonb_agg(jsonb_build_object('player_id',mp.player_id,'score',case when m.session_id=a and mp.player_id=first_id then 50 when mp.player_id=first_id then 60 when mp.player_id=second_id then 41 else 10 end)) from public.match_players mp join public.matches m on m.id=mp.match_id where m.id=t));
 end loop;
 if (select total_points from public.season_competition_standings where player_id=registration) is distinct from 100.5::numeric then raise exception 'expected 50 + (60+41)/2'; end if;
 if exists(select from public.season_competition_standings where season_id=season and player_id in(first_id,second_id)) then raise exception 'duplicate individual standings'; end if;
 if (select total_points from public.season_standings where player_id=first_id and season_id=season)<>110 then raise exception 'preserve individual history'; end if;
 if (select combined_score from public.shared_registration_score_history where registration_id=registration and session_id=b)<>50.5 then raise exception 'score breakdown'; end if;
 perform public.remove_shared_registration(registration);
 if (select total_points from public.season_competition_standings where player_id=registration) is distinct from 100.5::numeric then raise exception 'Ended pair lost its points'; end if;
 if exists(select from public.season_competition_standings where season_id=season and player_id in(first_id,second_id) and total_points<>0) then raise exception 'Shared points counted twice'; end if;
end $$;

do $$
declare a uuid:=pg_temp.mk_league(9); org uuid:=pg_temp.organizer_of(a); season uuid; league uuid;
 f uuid; g uuid; b uuid; c uuid; d uuid; reg uuid;
begin
 select season_id into season from public.league_sessions where id=a;
 select league_id into league from public.seasons where id=season;
 select min(profile_id::text)::uuid,max(profile_id::text)::uuid into f,g
   from public.league_members where league_id=league and profile_id<>org;
 update public.league_sessions set date_time=now()+interval '1 day' where id=a;
 insert into public.league_sessions(season_id,sequence,date_time,location) values(season,2,now()+interval '8 days','Test') returning id into b;
 insert into public.league_sessions(season_id,sequence,date_time,location) values(season,3,now()+interval '15 days','Test') returning id into c;
 insert into public.league_sessions(season_id,sequence,date_time,location) values(season,4,now()+interval '22 days','Test') returning id into d;
 perform pg_temp.act_as(f);
 perform public.set_session_attendance(a,'out');
 perform public.set_session_attendance(b,'in');
 perform public.set_session_attendance(c,'in');
 perform public.set_session_attendance(d,'out');
 perform pg_temp.act_as(g);
 perform public.set_session_attendance(c,'in');
 perform public.set_session_attendance(d,'out');
 perform pg_temp.act_as(org);
 reg:=public.create_shared_registration(season,f,g);
 if (select primary_player from public.shared_registration_schedule where session_id=a) is distinct from g then raise exception 'Ignored decline'; end if;
 if (select primary_player from public.shared_registration_schedule where session_id=b) is distinct from f then raise exception 'Ignored confirmation'; end if;
 if not exists(select from public.shared_registration_schedule where session_id=c and extra='requested') or (select going from public.session_attendance_summary where session_id=c)<>8 then raise exception 'Both confirmations need approval'; end if;
 if (select going from public.session_attendance_summary where session_id=d)<>7 then raise exception 'Ignored two declines'; end if;
 perform public.draw_session_with_rule(b,'balanced');
 delete from public.league_members where league_id=league and profile_id=f;
 if exists(select from public.shared_registration_schedule where registration_id=reg) then raise exception 'Departure left an active schedule'; end if;
 if exists(select from public.matches m join public.match_players mp on mp.match_id=m.id where m.session_id=b and mp.player_id=f) then raise exception 'Departed player kept a chair'; end if;
 if not exists(select from public.effective_session_regulars where session_id=b and profile_id=g and not shared and status is null) then raise exception 'Partner cannot attend independently'; end if;
 perform pg_temp.act_as(g);
 perform public.set_session_attendance(b,'out');
 perform public.set_session_attendance(b,'in');
end $$;
rollback;
