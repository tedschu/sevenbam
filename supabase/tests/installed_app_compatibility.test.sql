-- What version 1.0.2 of the iPhone app needs, and a former member's own games.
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
  select pg_temp.mk_user('Organizer') org, pg_temp.mk_user('Former member') host,
  pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() other_league, gen_random_uuid() game;
grant select on fixture to authenticated;
insert into public.leagues(id,name,created_by,invite_token)
  select league,'Test Club',org,'compat-club-invite' from fixture
  union all select other_league,'Other Club',org,'compat-other-invite' from fixture;
insert into public.league_members(league_id,profile_id) select league,host from fixture;
insert into public.matches(id,host_id,league_id,date_time,location)
  select game,host,league,now()+interval '3 days','Hall' from fixture;

set local role authenticated;

do $$
declare f fixture%rowtype; v_count int; v_token text;
begin
  select * into f from fixture;

  perform pg_temp.act_as(f.host);
  select invite_token into v_token from public.leagues where id=f.league;
  if v_token is distinct from 'compat-club-invite' then
    raise exception 'A member on 1.0.2 cannot load their leagues.';
  end if;

  perform pg_temp.act_as(f.outsider);
  select count(*) into v_count from public.leagues where id=f.league;
  if v_count <> 0 then raise exception 'An outsider can read an invitation.'; end if;

  perform pg_temp.act_as(f.host);
  delete from public.league_members where league_id=f.league and profile_id=f.host;
  select count(*) into v_count from public.leagues where id=f.league;
  if v_count <> 0 then raise exception 'A former member can still read the invitation.'; end if;

  update public.matches set notes='Bring a set' where id=f.game;
  get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'A former member cannot edit their own game.'; end if;

  begin
    update public.matches set league_id=f.other_league where id=f.game;
    raise exception 'A host tagged a game with a league they are not in.' using errcode='P0002';
  exception when insufficient_privilege then null;
  end;

  update public.matches set status='canceled' where id=f.game;
  get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'A former member cannot cancel their own game.'; end if;

  update public.matches set league_id=null where id=f.game;
  begin
    update public.matches set league_id=f.league where id=f.game;
    raise exception 'A former member put the tag back.' using errcode='P0002';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
