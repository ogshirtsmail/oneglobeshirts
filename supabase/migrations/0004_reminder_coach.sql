-- AI talking ideas (Claude) for each reminder: what to say, questions, vocabulary, SMS / WhatsApp drafts.
alter table public.reminders
  add column if not exists coach jsonb,
  add column if not exists coach_tone text check (coach_tone is null or coach_tone in ('friendly', 'professional', 'firm')),
  add column if not exists coach_at timestamptz;
