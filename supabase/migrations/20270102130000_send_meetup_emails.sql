-- Meetup emails were queued but never sent, for two reasons:
--
-- 1. The minute job called extensions.http_post. pg_net always puts its
--    functions in the net schema, so every run with something queued failed.
-- 2. The saved key was still the example text from the setup notes, so the
--    sender would have turned the call away even with the right name.

-- A password shared by this database and the sender, and nobody else. It is made
-- here so no one has to copy a service key into Vault. All it can do is ask the
-- sender to send what is already queued.
do $$
declare
  fresh text := encode(extensions.gen_random_bytes(32), 'hex');
  existing uuid := (select id from vault.decrypted_secrets where name = 'notify_dropouts_key');
begin
  if existing is null then
    perform vault.create_secret(fresh, 'notify_dropouts_key');
  else
    perform vault.update_secret(existing, fresh);
  end if;
end $$;

-- How the sender checks a caller.
create function public.is_outbox_caller(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from vault.decrypted_secrets
    where name = 'notify_dropouts_key' and length(p_key) = 64 and decrypted_secret = p_key
  );
$$;
revoke all on function public.is_outbox_caller(text) from public, anon, authenticated;
grant execute on function public.is_outbox_caller(text) to service_role;

create or replace function public.dispatch_notification_outbox()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  -- News about a meetup is no use a day late. Retire it before every send, so a
  -- backlog can never go out in one burst. The rows stay, with the reason.
  update public.notification_outbox
  set attempts = 5, last_error = 'Not sent: it waited more than a day.'
  where sent_at is null and attempts < 5 and created_at < now() - interval '1 day';

  if not exists (
    select 1 from public.notification_outbox where sent_at is null and attempts < 5
  ) then
    return;
  end if;

  select decrypted_secret into v_url
  from vault.decrypted_secrets where name = 'notify_dropouts_url';

  select decrypted_secret into v_key
  from vault.decrypted_secrets where name = 'notify_dropouts_key';

  if v_url is null or v_key is null then
    raise warning 'dispatch_notification_outbox: notify_dropouts_url or notify_dropouts_key is not in the vault; notices are queuing up unsent.';
    return;
  end if;

  -- pg_net sends after this commits, so a slow sender costs the job nothing.
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-outbox-key', v_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end;
$$;
revoke all on function public.dispatch_notification_outbox() from public, anon, authenticated;
