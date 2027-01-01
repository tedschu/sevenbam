-- Saying the invite link was shared: organizers only, and private to them.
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

create temp table f as select pg_temp.mk_user('org') org, pg_temp.mk_user('mem') mem, pg_temp.mk_user('out') outsider, gen_random_uuid() league;
grant select on f to authenticated;
insert into public.leagues(id, name, created_by, invite_token) select league, 'Prairie', org, 'shared-a' from f;
insert into public.league_members(league_id, profile_id, role) select league, mem, 'member' from f;

do $$ declare x record; first_time timestamptz; begin
  select * into x from f;
  perform pg_temp.act_as(x.mem);
  perform pg_temp.refused(format('select public.mark_league_link_shared(%L)', x.league), 'Only an organizer%');
  perform pg_temp.act_as(x.outsider);
  perform pg_temp.refused(format('select public.mark_league_link_shared(%L)', x.league), 'Only an organizer%');

  perform pg_temp.act_as(x.org);
  perform pg_temp.expect(public.league_link_shared(x.league), false);
  perform public.mark_league_link_shared(x.league);
  perform pg_temp.expect(public.league_link_shared(x.league), true);

  -- Twice is harmless and keeps the first time.
  update public.leagues set link_shared_at = '2027-01-01' where id = x.league;
  perform public.mark_league_link_shared(x.league);
  select link_shared_at into first_time from public.leagues where id = x.league;
  perform pg_temp.expect(first_time, '2027-01-01'::timestamptz);

  perform pg_temp.act_as(x.mem);
  perform pg_temp.expect(public.league_link_shared(x.league), false);

  update public.leagues set archived_at = now() where id = x.league;
  perform pg_temp.act_as(x.org);
  perform pg_temp.refused(format('select public.mark_league_link_shared(%L)', x.league), 'Only an organizer%');
end $$;

select pg_temp.act_as(mem) from f;
set local role authenticated;
do $$ begin
  perform pg_temp.refused('select link_shared_at from public.leagues', 'permission denied%');
end $$;
reset role;
rollback;
