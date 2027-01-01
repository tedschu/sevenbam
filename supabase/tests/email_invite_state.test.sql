-- Why an emailed invite is or is not showing, for whoever opened the email.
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

create temp table f as select pg_temp.mk_user('org') org, pg_temp.mk_user('ann') ann, pg_temp.mk_user('bob') bob, gen_random_uuid() league;
insert into public.leagues(id, name, created_by, invite_token) select league, 'Prairie', org, 'state-a' from f;

do $$ declare x record; v uuid; begin
  select * into x from f;
  perform pg_temp.act_as(x.org);
  v := public.invite_to_league(x.league, pg_temp.mail(x.ann));

  perform pg_temp.act_as(x.ann);
  perform pg_temp.expect(public.email_invite_state(v), 'waiting');
  perform pg_temp.expect(public.email_invite_state(gen_random_uuid()), 'gone');
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect(public.email_invite_state(v), 'other_address');

  -- Saying no stays private: somebody else gets the same answer as before.
  perform pg_temp.act_as(x.ann);
  perform public.answer_league_invite(v, false);
  perform pg_temp.expect(public.email_invite_state(v), 'gone');
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect(public.email_invite_state(v), 'other_address');

  -- Already in the league under another address: nothing to sort out.
  insert into public.league_members(league_id, profile_id, role) values (x.league, x.bob, 'member');
  perform pg_temp.expect(public.email_invite_state(v), 'joined');
  delete from public.league_members where league_id = x.league and profile_id = x.bob;

  perform pg_temp.act_as(x.org);
  perform public.cancel_league_invite(v);
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect(public.email_invite_state(v), 'gone');
end $$;

set local role anon;
do $$ begin
  perform pg_temp.refused('select public.email_invite_state(gen_random_uuid())', 'permission denied%');
end $$;
reset role;
rollback;
