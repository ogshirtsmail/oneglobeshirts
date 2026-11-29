# Order system — setup notes

Customer journey: **Request a Quote → Design Your Own Shirt / Request a Design → Approve Design →
Request a Physical Sample → Approve Physical Sample → Order Status → Shipping Details →
Shipping Status → Feedback**, with **Chat with Sales** at every step.

| Page | Who | What |
|---|---|---|
| `/orders/new` | Customers | Request a Quote (step 1) |
| `/orders/<order no>?key=…` | Customer with the private link | Order page: steps, actions, chat, history |
| `/orders/find` | Customers | Re-send the private link by email |
| `/admin/orders` | Admin IPs only | All orders, filters, unread chat |
| `/admin/orders/<order no>` | Admin IPs only | Act on each step as Owner / Sales / Production |

## Database (Supabase)
- Project: **og-orders** (`ukoxloxoqkyckorgzfyh`, us-east-1), organization "ogshirtsmail's Org"
- Schema: `supabase/migrations/0001_order_workflow.sql` (tables `orders`, `order_events`,
  `order_messages`, `order_files`; RLS on with no policies; private bucket `order-files`)
- The website talks to Supabase only from server code with the secret key.

## Vercel environment variables
| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://ukoxloxoqkyckorgzfyh.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key (`sb_secret_…`) — Project Settings → API Keys |
| `SMTP_USER` / `SMTP_PASS` | Gmail address + app password (already used by the quote form) — order emails |
| `ORDERS_TO_EMAIL` (optional) | Where team notifications go (default: QUOTE_TO_EMAIL / site email) |
| `SITE_URL` (optional) | Defaults to `https://ogshirtsusa.com` (used in email links) |

**After changing environment variables:** redeploy the **latest** deployment
(Vercel → Deployments → the top one → ⋯ → Redeploy). Redeploying an older deployment
puts the old version of the site back live.

## Reminders (`/admin/reminders`, admin IPs only)
Reminders for calls, designs, the India team, follow-ups etc. — type dropdown or custom text, date & time,
repeat (daily / weekdays / weekly / monthly), month calendar, and alerts by **email, SMS and WhatsApp** to you.
A daily summary of the day's reminders can go out at a set hour.

- Tables: `reminders`, `reminder_log`, `reminder_settings` (`supabase/migrations/0002_reminders.sql`, `0003_reminder_nag.sql`).
- **Keep reminding me until done** (15 / 30 / 60 / 120 min): after a reminder goes off it's sent again at that interval
  until it's ticked done. Every message has a “Mark done” link (`/r/<id>?k=…`, signed with the reminder secret) that
  works from a phone; opening the link only shows a button, so link previews can't tick it by accident.
- Timing: the database's scheduler (pg_cron + pg_net) calls `POST /api/reminders/run` every minute with the
  secret in `reminder_settings.cron_secret`. Times are in `reminder_settings.timezone` (America/Phoenix).
  The page shows a warning if the checker hasn't run for a few minutes.
- Email: the site's Gmail (`SMTP_USER` / `SMTP_PASS`) — works with no extra setup.
- WhatsApp (free): CallMeBot — message +34 644 66 32 62 on WhatsApp with `I allow callmebot to send me messages`,
  then paste the API key it replies with on the Reminders page.
- SMS (and optionally WhatsApp, paid): Twilio — add in Vercel `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_SMS_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`), and `TWILIO_WHATSAPP_FROM` for WhatsApp, then redeploy the latest
  deployment. US numbers may need Twilio's A2P 10DLC / toll-free verification before texts are delivered.
- **Talking ideas (Claude AI)**: each reminder gets a guide written by Claude — goal, how to start, what to say,
  questions, replies to likely objections, closing, useful vocabulary, and ready-to-send SMS / WhatsApp drafts
  (tone: friendly / professional / polite but firm). Written automatically when a reminder is saved (or when it
  goes off, if missing); "Rewrite ideas" on the page. The reminder SMS/WhatsApp includes the opening line; the
  email includes the whole guide. Needs an AI key in Vercel:
  `GEMINI_API_KEY` (Google Gemini free tier, key from aistudio.google.com; `GEMINI_MODEL` optional, default
  `gemini-3.8-flash`, falls back to `gemini-flash-latest`) or `ANTHROPIC_API_KEY` (Claude, paid; `ANTHROPIC_MODEL`
  optional, default `claude-sonnet-5-5`). With both keys Claude is used unless `AI_PROVIDER=gemini`. Gemini's free
  tier may use prompts to improve Google's products. Stored in `reminders.coach` (`0004_reminder_coach.sql`).
