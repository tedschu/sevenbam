-- Error reports: nothing personal kept, a warning only for what is broken, and nobody else can read them.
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

create function pg_temp.expect(p_ok boolean, p_what text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception '%',p_what; end if; end $$;
create temporary table who as select pg_temp.mk_user('Owner') as owner;
insert into public.site_health_viewers select owner from who;
delete from public.error_reports;
create function pg_temp.warned() returns bigint language sql as $$ select count(*) from sevenbam_private.site_issues() where check_key='errors' $$;

-- A signed-out visitor can report, and cannot read.
set local role anon;
select public.report_error('web','/leagues?invite=abc','Bad "Ann Lee" ann@test.local https://x.test/a?b 0b8f6c1e-1111-4222-8333-444455556666 6305551234 (reading ''name'')','1.1.0',false);
do $$ declare blocked int:=0; q text; begin
  foreach q in array array['select * from public.error_reports','select public.report_server_error(''x'',''y'')','select sevenbam_private.recent_errors()'] loop
    begin execute q; exception when insufficient_privilege then blocked:=blocked+1; end;
  end loop;
  if blocked<>3 then raise exception 'A visitor got through: % of 3 blocked',blocked; end if;
end $$;
reset role;

do $$
declare r public.error_reports; i int;
begin
  select * into strict r from public.error_reports;
  perform pg_temp.expect(r.problem='Bad [text] [email] [link] [id] [number] (reading name)','Something personal was kept: '||r.problem);

  -- Once or twice is noise. Three times in a day is broken.
  perform pg_temp.expect(pg_temp.warned()=0,'Warned about a one-off');
  delete from public.error_reports;
  for i in 1..2 loop perform public.report_error('web','/matches','Oops','1.1.0',false); end loop;
  perform pg_temp.expect(pg_temp.warned()=0,'Warned after two');
  perform public.report_error('web','/matches','Oops','1.1.0',false);
  perform pg_temp.expect(pg_temp.warned()=1 and (select times from public.error_reports)=3,'Did not warn after three');

  -- Three spread over days is still noise.
  delete from public.error_reports;
  for i in 1..4 loop
    perform public.report_error('web','/matches','Now and then','1.1.0',false);
    update public.error_reports set day_from=day_from-interval '25 hours';
  end loop;
  perform pg_temp.expect(pg_temp.warned()=0,'Warned about something that happens once a day');

  -- A crashed screen warns the first time, and a server function after three.
  perform public.report_error('iphone','/leagues','Crash','1.1.0',true);
  perform pg_temp.expect(pg_temp.warned()=1,'A crash did not warn at once');
  for i in 1..3 loop perform public.report_server_error('dues-checkout','Answered 502 stripe_unavailable'); end loop;
  perform pg_temp.expect(pg_temp.warned()=2,'A failing server function did not warn');

  -- On the page: only what is broken, in plain words, until dismissed.
  perform pg_temp.act_as((select owner from who));
  perform pg_temp.expect(jsonb_array_length(public.site_health()->'errors')=2
    and public.site_health()->'errors' @> '[{"place":"Paying dues","source":"Server","times":3},{"place":"My Leagues","source":"iPhone","times":1}]','Wrong list on the page');
  perform public.dismiss_site_check('errors',true);
  perform public.report_server_error('dues-checkout','Answered 502 stripe_unavailable');
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"errors","dismissed":true}]','The same problem came back after being dismissed');
  perform public.report_error('web','/profile','A new crash','1.1.0',true);
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"errors","dismissed":false}]','A new problem stayed hidden');

  -- It clears a week after it stops, and is deleted after 90 days.
  update public.error_reports set last_at=now()-interval '8 days';
  perform pg_temp.expect(pg_temp.warned()=0,'An old problem still warns');
  update public.error_reports set last_at=now()-interval '91 days' where source='iphone';
  perform sevenbam_private.purge_error_reports();
  perform pg_temp.expect(not exists(select from public.error_reports where source='iphone') and exists(select from public.error_reports),'Deleted the wrong reports');

  -- A flood stops at 200 new problems a day, and made-up sources are ignored.
  delete from public.error_reports;
  for i in 1..230 loop perform public.report_error('web','/x','Flood '||chr(65+i%26)||chr(65+i/26),'1.1.0',false); end loop;
  perform public.report_error('server','/x','Pretending','1.1.0',true);
  perform pg_temp.expect((select count(*) from public.error_reports)=200,'The daily limit did not hold');
end $$;
rollback;
