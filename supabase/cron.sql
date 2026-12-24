-- Runs the daily cash reminder check every 5 minutes from Supabase, so any
-- reminder time picked in the app (to the minute) is honoured on Vercel.
-- The endpoint sends at most once per IST day, at or after the chosen time.
--
-- Before running: replace YOUR_DOMAIN and YOUR_CRON_SECRET (same value as
-- CRON_SECRET in Vercel's Environment Variables). Run once in the SQL editor.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('pVs2M_3bISnKVQPGSHcARr469dbJBz0A66WFqvQ9Mb8', 'mmt_cron_secret')
where not exists (select 1 from vault.secrets where name = 'mmt_cron_secret');

select cron.unschedule('mmt-cash-reminder')
where exists (select 1 from cron.job where jobname = 'mmt-cash-reminder');

select cron.schedule(
  'mmt-cash-reminder',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := 'https://my-money-tracker-kohl.vercel.app/api/cron/cash-reminder',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mmt_cron_secret')
    ),
    timeout_milliseconds := 10000
  );
  $$
);

-- Check recent runs:
--   select status_code, content, created from net._http_response order by created desc limit 10;
-- Stop the schedule:
--   select cron.unschedule('mmt-cash-reminder');
