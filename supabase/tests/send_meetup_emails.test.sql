-- The minute job really calls the sender, with a key the sender accepts, and
-- never sends anything more than a day old.
\set ON_ERROR_STOP on
\timing off

begin;

do $$
declare
  org uuid := gen_random_uuid();
  league uuid; season uuid; meetup uuid; old_notice uuid; new_notice uuid;
  calls_before bigint; call record; v_key text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token,
    email_change, email_change_token_new, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', org, 'authenticated', 'authenticated',
    'outbox.' || org || '@test.local', '', now(), now(), now(), '{}',
    '{"full_name":"Outbox"}', '', '', '', '', '', '');
  insert into public.leagues (name, created_by, invite_token)
    values ('Outbox test', org, 'outbox-' || org) returning id into league;
  insert into public.seasons (league_id, name) values (league, 'Winter') returning id into season;
  insert into public.league_sessions (season_id, sequence, date_time, location)
    values (season, 1, now() + interval '5 days', 'Library') returning id into meetup;

  delete from public.notification_outbox;
  delete from vault.secrets where name = 'notify_dropouts_url';
  perform vault.create_secret('http://127.0.0.1:9/notify', 'notify_dropouts_url');
  select count(*) into calls_before from net.http_request_queue;

  insert into public.notification_outbox (kind, recipient_id, subject_id, session_id, created_at)
    values ('dropout', org, org, meetup, now() - interval '25 hours') returning id into old_notice;
  perform public.drain_notification_outbox();
  if (select count(*) from net.http_request_queue) <> calls_before then
    raise exception 'The sender was called for an old notice alone';
  end if;
  if not exists (select from public.notification_outbox where id = old_notice and sent_at is null
      and attempts = 5 and last_error like 'Not sent%')
     or exists (select from public.pending_notifications where id = old_notice) then
    raise exception 'A notice more than a day old can still be sent';
  end if;

  insert into public.notification_outbox (kind, recipient_id, subject_id, session_id, created_at)
    values ('dropout', org, org, meetup, now() - interval '23 hours') returning id into new_notice;
  perform public.drain_notification_outbox();
  if (select count(*) from net.http_request_queue) <> calls_before + 1 then
    raise exception 'The sender was not called for a fresh notice';
  end if;
  if (select array_agg(id) from public.pending_notifications) is distinct from array[new_notice] then
    raise exception 'The sender would not be given exactly the fresh notice';
  end if;

  select * into call from net.http_request_queue order by id desc limit 1;
  v_key := call.headers ->> 'x-outbox-key';
  if call.url <> 'http://127.0.0.1:9/notify' or not public.is_outbox_caller(v_key) then
    raise exception 'The sender would turn this call away';
  end if;
  if public.is_outbox_caller('<service-role-key>') or public.is_outbox_caller('')
     or public.is_outbox_caller(null) or public.is_outbox_caller(repeat('0', 64)) then
    raise exception 'The sender accepts a key it should not';
  end if;
  if has_function_privilege('authenticated', 'public.is_outbox_caller(text)', 'execute')
     or has_function_privilege('anon', 'public.is_outbox_caller(text)', 'execute')
     or has_function_privilege('authenticated', 'public.dispatch_notification_outbox()', 'execute') then
    raise exception 'App users can reach the sender plumbing';
  end if;
end $$;

rollback;
