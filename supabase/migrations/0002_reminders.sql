-- Admin Reminders: reminders, where to send them, a send log, and an every-minute
-- scheduler (pg_cron + pg_net) that calls the website's /api/reminders/run.
-- RLS is on with no policies: only the server (secret key) can read or write.

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  type text not null default 'custom',
  title text not null,
  notes text,
  order_ref text,
  remind_at timestamptz not null,            -- next (or last) time it goes off
  repeat text not null default 'none' check (repeat in ('none','daily','weekdays','weekly','monthly')),
  channels text[] not null default '{email}',
  status text not null default 'scheduled' check (status in ('scheduled','sent','done','cancelled')),
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reminders_due_idx on public.reminders (remind_at) where status = 'scheduled';
alter table public.reminders enable row level security;

create table if not exists public.reminder_log (
  id bigint generated always as identity primary key,
  reminder_id uuid references public.reminders(id) on delete set null,
  title text not null,
  channel text not null,
  ok boolean not null,
  error text,
  sent_at timestamptz not null default now()
);
create index if not exists reminder_log_sent_idx on public.reminder_log (sent_at desc);
create index if not exists reminder_log_reminder_idx on public.reminder_log (reminder_id);
alter table public.reminder_log enable row level security;

create table if not exists public.reminder_settings (
  id int primary key default 1 check (id = 1),
  timezone text not null default 'America/Phoenix',
  email_to text default 'ogshirtsmail@gmail.com',
  sms_to text,
  whatsapp_to text,
  callmebot_key text,
  digest_enabled boolean not null default true,
  digest_hour int not null default 8 check (digest_hour between 0 and 23),
  digest_channels text[] not null default '{email}',
  last_digest_date date,
  last_run_at timestamptz,
  cron_secret text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into public.reminder_settings (id) values (1) on conflict (id) do nothing;
alter table public.reminder_settings enable row level security;

-- ---------------------------------------------------------------- scheduler
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Every minute: POST to the site with the secret from reminder_settings.
select cron.unschedule('og-reminders') where exists (select 1 from cron.job where jobname = 'og-reminders');
select cron.schedule(
  'og-reminders',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://ogshirtsusa.com/api/reminders/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-reminder-secret', (select cron_secret from public.reminder_settings where id = 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
-- Keep pg_net's response table and cron's run history small.
select cron.unschedule('og-reminders-cleanup') where exists (select 1 from cron.job where jobname = 'og-reminders-cleanup');
select cron.schedule(
  'og-reminders-cleanup',
  '17 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '3 days'; $$
);
