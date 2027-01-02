-- Meetup emails are checked every 5 minutes, by one job that is switched on.
-- Runs against a real scheduler in the PR checks. The local test database has none.
\set ON_ERROR_STOP on
do $$
declare ok boolean;
begin
  if to_regclass('cron.job') is null then return; end if;
  select count(*) = 1 and bool_and(active and schedule = '*/5 * * * *') into ok
    from cron.job where jobname = 'drain-notification-outbox';
  if not ok then raise exception 'The email job is missing, switched off or on the wrong schedule'; end if;
end $$;
