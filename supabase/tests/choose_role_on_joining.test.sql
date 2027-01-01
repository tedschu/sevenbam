-- Choosing regular or substitute when accepting an invite, and the dues that follow.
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
create function pg_temp.act_as(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true),
    set_config('request.jwt.claim.sub', p::text, true); $$;
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'allowed: %', p_sql;
exception when others then
  if sqlerrm not like p_like then raise exception 'expected % got % from %', p_like, sqlerrm, p_sql; end if;
end $$;
create function pg_temp.expect(p_got anyelement, p_want anyelement) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception 'expected % got %', p_want, p_got; end if; end $$;
create function pg_temp.mail(p uuid) returns text language sql as $$ select email::text from auth.users where id = p $$;


create temp table f as select pg_temp.mk_user('org') org, pg_temp.mk_user('ann') ann, pg_temp.mk_user('bob') bob,
  pg_temp.mk_user('cat') cat, pg_temp.mk_user('dee') dee, gen_random_uuid() league, gen_random_uuid() season;
insert into public.leagues(id, name, created_by, invite_token) select league, 'Prairie', org, 'choose-role' from f;
insert into public.seasons(id, league_id, name) select season, league, 'Winter' from f;

create function pg_temp.plays(p_league uuid, p uuid) returns text language sql as $$
  select case when is_regular and not is_substitute then 'regular' when is_substitute and not is_regular then 'substitute' else 'both' end
  from public.league_members where league_id = p_league and profile_id = p $$;

do $$ declare x record; v uuid; r record; begin
  select * into x from f;
  -- No dues: nothing to show either way.
  perform pg_temp.act_as(x.org);
  v := public.invite_to_league(x.league, pg_temp.mail(x.ann));
  perform pg_temp.act_as(x.ann);
  select * into r from public.my_league_invites();
  perform pg_temp.expect(r.has_dues, false);
  perform pg_temp.expect((public.preview_league_invite('choose-role')->>'hasDues')::boolean, false);

  insert into public.dues_test_leagues(league_id) values (x.league);
  insert into public.season_dues(season_id, regular_cents, substitute_cents) values (x.season, 10000, 2500);
  select * into r from public.my_league_invites();
  perform pg_temp.expect(r.has_dues, true);
  perform pg_temp.expect(r.dues_cents, 10000);
  perform pg_temp.expect(r.sub_dues_cents, 2500);
  perform pg_temp.expect((public.preview_league_invite('choose-role')->>'substituteCents')::int, 2500);

  -- By email as a substitute, and the substitute price follows.
  perform public.answer_league_invite(v, true, true);
  perform pg_temp.expect(pg_temp.plays(x.league, x.ann), 'substitute');
  perform pg_temp.expect(public.season_dues_kind(x.season, x.ann), 'substitute');

  -- By link, each way.
  perform pg_temp.act_as(x.bob);
  perform public.join_league_with_token('choose-role', true);
  perform pg_temp.expect(pg_temp.plays(x.league, x.bob), 'substitute');
  perform pg_temp.act_as(x.cat);
  perform public.join_league_with_token('choose-role', false);
  perform pg_temp.expect(public.season_dues_kind(x.season, x.cat), 'regular');

  -- An app that does not ask still adds a regular.
  perform pg_temp.act_as(x.dee);
  perform public.join_league_with_token('choose-role');
  perform pg_temp.expect(pg_temp.plays(x.league, x.dee), 'regular');

  -- Opening the link again does not change how a member plays.
  perform public.join_league_with_token('choose-role', true);
  perform pg_temp.expect(pg_temp.plays(x.league, x.dee), 'regular');

  -- Free for substitutes.
  update public.season_dues set substitute_cents = null where season_id = x.season;
  perform pg_temp.expect(public.preview_league_invite('choose-role')->>'substituteCents', null::text);
  perform pg_temp.expect((public.preview_league_invite('choose-role')->>'hasDues')::boolean, true);
end $$;

-- The member limit counts regulars. Substitutes and organizers who do not play are extra.
do $$ declare x record; r record; v_gus uuid := pg_temp.mk_user('gus'); v_left int; v_all int; v_regulars int; v_eve uuid := pg_temp.mk_user('eve'); v_fay uuid := pg_temp.mk_user('fay'); begin
  select * into x from f;
  select count(*) filter (where is_regular), count(*) into v_regulars, v_all from public.league_members where league_id = x.league;
  if v_all - v_regulars < 2 then raise exception 'this needs substitutes in the league'; end if;
  update public.leagues set is_public = true, max_members = v_regulars + 1 where id = x.league;
  perform pg_temp.act_as(v_eve);
  select seats_left, member_count into v_left, v_all from public.public_leagues() where id = x.league;
  perform pg_temp.expect(v_left, 1);
  perform pg_temp.expect(v_all, (select count(*)::int from public.league_members where league_id = x.league));
  select * into r from public.public_leagues() where id = x.league;
  perform pg_temp.expect(r.has_dues, true);
  perform pg_temp.expect(r.regular_dues_cents, 10000);
  perform pg_temp.expect(r.sub_dues_cents, null::int);
  -- Joining from Find a League as a substitute leaves the regular spot open.
  perform pg_temp.act_as(v_gus);
  perform public.join_public_league(x.league, true);
  perform pg_temp.expect(pg_temp.plays(x.league, v_gus), 'substitute');
  perform pg_temp.expect(public.season_dues_kind(x.season, v_gus), 'substitute');
  perform pg_temp.act_as(v_eve);
  -- An app that does not ask still adds a regular.
  perform public.join_public_league(x.league);
  perform pg_temp.expect(pg_temp.plays(x.league, v_eve), 'regular');
  perform pg_temp.act_as(v_fay);
  select seats_left into v_left from public.public_leagues() where id = x.league;
  perform pg_temp.expect(v_left, 0);
  perform pg_temp.refused(format('select public.join_public_league(%L)', x.league), 'That league is full.');
  -- A full league takes nobody new from Find a League, either way.
  perform pg_temp.refused(format('select public.join_public_league(%L, true)', x.league), 'That league is full.');
end $$;

set local role anon;
do $$ begin
  perform pg_temp.refused($q$select public.join_league_with_token('choose-role', true)$q$, 'permission denied%');
  perform pg_temp.refused('select public.answer_league_invite(gen_random_uuid(), true, true)', 'permission denied%');
  perform pg_temp.refused('select * from public.my_league_invites()', 'permission denied%');
  perform pg_temp.refused('select * from public.public_leagues()', 'permission denied%');
  perform pg_temp.refused('select public.join_public_league(gen_random_uuid(), true)', 'permission denied%');
end $$;
reset role;
rollback;
