-- "Keep reminding me until I mark it done": after a reminder goes off, send it again every
-- nag_minutes until it's marked done (or the next occurrence of a repeating reminder starts).
alter table public.reminders
  add column if not exists nag_minutes int check (nag_minutes is null or nag_minutes in (15, 30, 60, 120)),
  add column if not exists nag_next_at timestamptz,
  add column if not exists nag_count int not null default 0;
create index if not exists reminders_nag_idx on public.reminders (nag_next_at) where nag_next_at is not null;
