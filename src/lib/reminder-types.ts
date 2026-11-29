/**
 * Shared (client + server) definitions for the admin Reminders page.
 * No secrets or server-only imports in here.
 */

export const REMINDER_TYPES = [
  { key: "talk_india", label: "Talk to India team", color: "#e4572e" },
  { key: "customer_call", label: "Customer call", color: "#265ca0" },
  { key: "contact_customer", label: "Contact customer", color: "#1b998b" },
  { key: "send_design", label: "Send design to customer", color: "#7b2cbf" },
  { key: "request_design", label: "Request design", color: "#c2185b" },
  { key: "send_quote", label: "Send quote", color: "#0077b6" },
  { key: "follow_quote", label: "Follow up on quote", color: "#00838f" },
  { key: "payment", label: "Payment follow-up", color: "#2e7d32" },
  { key: "sample", label: "Physical sample", color: "#8d6e63" },
  { key: "production", label: "Check production status", color: "#ef6c00" },
  { key: "shipping", label: "Shipping / tracking update", color: "#5c6bc0" },
  { key: "feedback", label: "Ask customer for feedback", color: "#9e9d24" },
  { key: "meeting", label: "Meeting", color: "#455a64" },
  { key: "custom", label: "Custom (write your own)", color: "#6d4c41" },
] as const;

export type ReminderTypeKey = (typeof REMINDER_TYPES)[number]["key"];

export const typeInfo = (key: string) => REMINDER_TYPES.find((t) => t.key === key) || REMINDER_TYPES[REMINDER_TYPES.length - 1];

export const REPEATS = [
  { key: "none", label: "Doesn't repeat" },
  { key: "daily", label: "Every day" },
  { key: "weekdays", label: "Every weekday (Mon–Fri)" },
  { key: "weekly", label: "Every week" },
  { key: "monthly", label: "Every month" },
] as const;
export type RepeatKey = (typeof REPEATS)[number]["key"];

/** "Keep reminding me until I mark it done": re-send every N minutes after it goes off. */
export const NAG_OPTIONS = [
  { minutes: 0, label: "No — remind me once" },
  { minutes: 15, label: "Every 15 minutes until done" },
  { minutes: 30, label: "Every 30 minutes until done" },
  { minutes: 60, label: "Every hour until done" },
  { minutes: 120, label: "Every 2 hours until done" },
] as const;
export const nagLabel = (m: number | null) =>
  !m ? "" : m < 60 ? `every ${m} min until done` : m === 60 ? "every hour until done" : `every ${m / 60} hours until done`;

// ------------------------------------------------------------------ AI talking ideas
export const COACH_TONES = [
  { key: "friendly", label: "Friendly" },
  { key: "professional", label: "Professional" },
  { key: "firm", label: "Polite but firm" },
] as const;
export type CoachTone = (typeof COACH_TONES)[number]["key"];

/** Talking ideas Claude writes for a reminder. */
export type Coach = {
  goal: string; // what this conversation should achieve, one sentence
  opening: string[]; // ways to start
  talking_points: string[]; // full sentences to say, in order
  questions: string[]; // good questions to ask
  if_they_say: { they_say: string; you_say: string }[]; // likely replies / objections
  closing: string[]; // how to finish with a clear next step
  vocabulary: { phrase: string; meaning: string; example: string }[];
  sms: string[]; // ready-to-send texts (short)
  whatsapp: string; // friendlier WhatsApp version
  tips: string[]; // tone / delivery tips
};

export const CHANNELS = [
  { key: "email", label: "Email" },
  { key: "sms", label: "SMS" },
  { key: "whatsapp", label: "WhatsApp" },
] as const;
export type ChannelKey = (typeof CHANNELS)[number]["key"];

/** scheduled = waiting to go off · sent = went off, not ticked yet · done · cancelled */
export type ReminderStatus = "scheduled" | "sent" | "done" | "cancelled";

export type Reminder = {
  id: string;
  type: string;
  title: string;
  notes: string | null;
  order_ref: string | null;
  remind_at: string; // ISO (UTC) of the next / last occurrence
  repeat: RepeatKey;
  channels: ChannelKey[];
  status: ReminderStatus;
  last_sent_at: string | null;
  nag_minutes: number | null; // keep re-sending every N minutes until done (null = off)
  nag_next_at: string | null; // when the next "still not done" message goes out (null = nothing pending)
  nag_count: number; // how many "still not done" messages went out for the current occurrence
  coach: Coach | null; // AI talking ideas (Claude)
  coach_tone: CoachTone | null;
  coach_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ReminderSettings = {
  timezone: string;
  email_to: string | null;
  sms_to: string | null;
  whatsapp_to: string | null;
  callmebot_key_set: boolean; // the key itself never goes to the browser
  digest_enabled: boolean;
  digest_hour: number;
  digest_channels: ChannelKey[];
  last_run_at: string | null;
};

export type ChannelStatus = Record<ChannelKey, { ready: boolean; note: string }>;

export type ReminderLog = {
  id: number;
  reminder_id: string | null;
  title: string;
  channel: string;
  ok: boolean;
  error: string | null;
  sent_at: string;
};

// ------------------------------------------------------------------ time-zone helpers
// The admin works in one time zone (default America/Phoenix). Times are stored in UTC.

export type LocalParts = { y: number; m: number; d: number; h: number; mi: number; wd: number };

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  return f;
}
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock date/time in `tz` for an instant. */
export function localParts(date: Date, tz: string): LocalParts {
  const p: Record<string, string> = {};
  for (const x of partsFmt(tz).formatToParts(date)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: WD[p.weekday] ?? 0 };
}

function offsetMs(date: Date, tz: string) {
  const p = localParts(date, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(date.getTime() / 60000) * 60000;
}

/** The instant when the wall clock in `tz` shows y-m-d h:mi. Day/month overflow is normalised. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off1 = offsetMs(new Date(guess), tz);
  let t = guess - off1;
  const off2 = offsetMs(new Date(t), tz);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

/** "2026-11-29" + "09:30" in tz → Date, or null if the input isn't valid. */
export function parseLocal(date: string, time: string, tz: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  const tm = /^(\d{1,2}):(\d{2})$/.exec(time || "");
  if (!dm || !tm) return null;
  const [y, m, d, h, mi] = [+dm[1], +dm[2], +dm[3], +tm[1], +tm[2]];
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return zonedToUtc(y, m, d, h, mi, tz);
}

export const pad2 = (n: number) => String(n).padStart(2, "0");
export const ymd = (p: { y: number; m: number; d: number }) => `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The occurrence after `from` for a repeating reminder (same wall-clock time). */
export function stepOnce(from: Date, repeat: RepeatKey, tz: string, anchorDay?: number): Date | null {
  if (repeat === "none") return null;
  const p = localParts(from, tz);
  if (repeat === "daily") return zonedToUtc(p.y, p.m, p.d + 1, p.h, p.mi, tz);
  if (repeat === "weekly") return zonedToUtc(p.y, p.m, p.d + 7, p.h, p.mi, tz);
  if (repeat === "weekdays") {
    const add = p.wd === 5 ? 3 : p.wd === 6 ? 2 : 1;
    return zonedToUtc(p.y, p.m, p.d + add, p.h, p.mi, tz);
  }
  // monthly: same day of month, or the last day for short months
  const ny = p.m === 12 ? p.y + 1 : p.y,
    nm = p.m === 12 ? 1 : p.m + 1;
  const day = Math.min(anchorDay || p.d, daysInMonth(ny, nm));
  return zonedToUtc(ny, nm, day, p.h, p.mi, tz);
}

/** First occurrence strictly after `after`, starting from `start`. */
export function nextAfter(start: Date, repeat: RepeatKey, tz: string, after: Date): Date | null {
  if (repeat === "none") return null;
  const anchor = localParts(start, tz).d;
  let t: Date | null = start;
  for (let i = 0; i < 4000 && t && t <= after; i++) t = stepOnce(t, repeat, tz, anchor);
  return t;
}

/** Every occurrence between [from, to), for showing repeats on the calendar. */
export function occurrencesBetween(r: Pick<Reminder, "remind_at" | "repeat" | "status">, tz: string, from: Date, to: Date): Date[] {
  const start = new Date(r.remind_at);
  if (r.repeat === "none" || r.status === "done" || r.status === "cancelled") return start >= from && start < to ? [start] : [];
  const out: Date[] = [];
  const anchor = localParts(start, tz).d;
  let t: Date | null = start;
  for (let i = 0; i < 400 && t && t < to; i++) {
    if (t >= from) out.push(t);
    t = stepOnce(t, r.repeat, tz, anchor);
  }
  return out;
}

export function fmtWhen(iso: string | Date, tz: string, opts: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...opts,
  }).format(typeof iso === "string" ? new Date(iso) : iso);
}

export function fmtTime(iso: string | Date, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(
    typeof iso === "string" ? new Date(iso) : iso,
  );
}

/** Text used in SMS / WhatsApp and the email subject. */
export function reminderMessage(
  r: Pick<Reminder, "type" | "title" | "notes" | "order_ref" | "remind_at">,
  tz: string,
  opts: { nagNo?: number; doneLink?: string; nagMinutes?: number | null; at?: Date | string; opener?: string } = {},
) {
  const t = typeInfo(r.type);
  const head = r.type === "custom" || r.title === t.label ? r.title : `${t.label}: ${r.title}`;
  const bits = [opts.nagNo ? `🔁 Still not done (reminder ${opts.nagNo + 1}) — ${head}` : `⏰ OG reminder — ${head}`];
  if (r.order_ref) bits.push(`Order/customer: ${r.order_ref}`);
  if (r.notes) bits.push(r.notes);
  bits.push(fmtWhen(opts.at || r.remind_at, tz));
  if (opts.opener) bits.push(`💬 Start with: “${opts.opener}”`);
  if (opts.nagMinutes) bits.push(`I'll remind you ${nagLabel(opts.nagMinutes)}.`);
  if (opts.doneLink) bits.push(`Mark done: ${opts.doneLink}`);
  return bits.join("\n");
}
