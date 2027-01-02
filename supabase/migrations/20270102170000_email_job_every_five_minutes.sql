-- Check for waiting meetup emails every 5 minutes instead of every minute. Most
-- checks find nothing, and each one adds a line to a history nobody trims.
do $$ begin
  -- The local test database has no scheduler.
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(j.jobid, schedule := '*/5 * * * *')
      from cron.job j where j.jobname = 'drain-notification-outbox';
  end if;
end $$;
