import { createHmac, timingSafeEqual } from "node:crypto";
import { dbDelete, dbInsert, dbSelect, dbUpdate, eq } from "./supabase";
import {
  CHANNELS,
  NAG_OPTIONS,
  REMINDER_TYPES,
  REPEATS,
  type ChannelKey,
  type Reminder,
  type ReminderLog,
  type ReminderSettings,
  type RepeatKey,
  fmtTime,
  localParts,
  nextAfter,
  occurrencesBetween,
  parseLocal,
  reminderMessage,
  typeInfo,
  ymd,
  zonedToUtc,
} from "./reminder-types";
import { channelStatus, sendAll, type SendTargets } from "./reminder-notify";
import { coachModelLabel, coachReady, coachText, generateCoach } from "./reminder-coach";
import { COACH_TONES, type CoachTone } from "./reminder-types";

/** Server-only logic for the admin Reminders page and the every-minute runner. */

export class ReminderError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type SettingsRow = {
  id: number;
  timezone: string;
  email_to: string | null;
  sms_to: string | null;
  whatsapp_to: string | null;
  callmebot_key: string | null;
  digest_enabled: boolean;
  digest_hour: number;
  digest_channels: ChannelKey[];
  last_digest_date: string | null;
  last_run_at: string | null;
  cron_secret: string;
};

const FIELDS =
  "id,type,title,notes,order_ref,remind_at,repeat,channels,status,last_sent_at,nag_minutes,nag_next_at,nag_count,coach,coach_tone,coach_at,created_at,updated_at";

const SITE = (process.env.SITE_URL || "https://ogshirtsusa.com").replace(/\/$/, "");

export async function getSettingsRow(): Promise<SettingsRow> {
  const rows = await dbSelect<SettingsRow>("reminder_settings", "select=*&id=eq.1");
  if (!rows[0]) throw new ReminderError("Reminders aren't set up in the database yet.", 503);
  return rows[0];
}

export const targetsOf = (s: SettingsRow): SendTargets => ({
  email_to: s.email_to,
  sms_to: s.sms_to,
  whatsapp_to: s.whatsapp_to,
  callmebot_key: s.callmebot_key,
});

export function publicSettings(s: SettingsRow): ReminderSettings {
  return {
    timezone: s.timezone,
    email_to: s.email_to,
    sms_to: s.sms_to,
    whatsapp_to: s.whatsapp_to,
    callmebot_key_set: Boolean(s.callmebot_key),
    digest_enabled: s.digest_enabled,
    digest_hour: s.digest_hour,
    digest_channels: s.digest_channels || [],
    last_run_at: s.last_run_at,
  };
}

export async function settingsPayload() {
  const s = await getSettingsRow();
  return { settings: publicSettings(s), channels: channelStatus(targetsOf(s)), ai: { ready: coachReady(), model: coachModelLabel() } };
}

// ------------------------------------------------------------------ validation

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const phone = (v: unknown) => {
  const s = str(v, 30).replace(/[\s().-]/g, "");
  if (!s) return null;
  if (!/^\+\d{7,15}$/.test(s)) throw new ReminderError("Phone numbers need the country code, e.g. +1 602 555 0123 or +91 98765 43210.");
  return s;
};
const channelList = (v: unknown): ChannelKey[] =>
  Array.isArray(v) ? CHANNELS.map((c) => c.key).filter((k) => (v as unknown[]).includes(k)) : [];

export async function saveSettings(body: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  if ("email_to" in body) {
    const e = str(body.email_to, 200);
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ReminderError("That email address doesn't look right.");
    patch.email_to = e || null;
  }
  if ("sms_to" in body) patch.sms_to = phone(body.sms_to);
  if ("whatsapp_to" in body) patch.whatsapp_to = phone(body.whatsapp_to);
  if ("callmebot_key" in body) {
    const k = str(body.callmebot_key, 100);
    if (k === "__clear__") patch.callmebot_key = null;
    else if (k) patch.callmebot_key = k; // blank = keep the saved key
  }
  if ("digest_enabled" in body) patch.digest_enabled = Boolean(body.digest_enabled);
  if ("digest_hour" in body) {
    const h = Number(body.digest_hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) throw new ReminderError("Pick an hour for the daily summary.");
    patch.digest_hour = h;
  }
  if ("digest_channels" in body) patch.digest_channels = channelList(body.digest_channels);
  if ("timezone" in body) {
    const tz = str(body.timezone, 60);
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
    } catch {
      throw new ReminderError("Unknown time zone.");
    }
    patch.timezone = tz;
  }
  if (Object.keys(patch).length) await dbUpdate("reminder_settings", "id=eq.1", patch);
  return settingsPayload();
}

function reminderFields(body: Record<string, unknown>, tz: string, partial: boolean) {
  const out: Record<string, unknown> = {};
  if (!partial || "type" in body) {
    const type = str(body.type, 40);
    if (!REMINDER_TYPES.some((t) => t.key === type)) throw new ReminderError("Pick a reminder type.");
    out.type = type;
  }
  if (!partial || "title" in body || "type" in body) {
    const title = str(body.title, 200);
    const type = (out.type as string) || str(body.type, 40);
    if (!title && type === "custom") throw new ReminderError("Write what the reminder is for.");
    out.title = title || typeInfo(type).label;
  }
  if (!partial || "notes" in body) out.notes = str(body.notes, 2000) || null;
  if (!partial || "order_ref" in body) out.order_ref = str(body.order_ref, 120) || null;
  if (!partial || "date" in body || "time" in body) {
    const when = parseLocal(str(body.date, 10), str(body.time, 5), tz);
    if (!when) throw new ReminderError("Pick a date and time.");
    out.remind_at = when.toISOString();
  }
  if (!partial || "repeat" in body) {
    const rep = str(body.repeat, 20) || "none";
    if (!REPEATS.some((r) => r.key === rep)) throw new ReminderError("Unknown repeat option.");
    out.repeat = rep;
  }
  if (!partial || "channels" in body) out.channels = channelList(body.channels);
  if (!partial || "nag_minutes" in body) {
    const n = Number(body.nag_minutes || 0);
    if (!NAG_OPTIONS.some((o) => o.minutes === n)) throw new ReminderError("Unknown “keep reminding me” option.");
    out.nag_minutes = n || null;
  }
  return out;
}

// ------------------------------------------------------------------ CRUD

export async function listReminders(): Promise<Reminder[]> {
  // Everything not deleted; the page filters and expands repeats itself. Old finished
  // one-off reminders (over ~13 months) are left out to keep the list small.
  const since = new Date(Date.now() - 400 * 864e5).toISOString();
  return dbSelect<Reminder>(
    "reminders",
    `select=${FIELDS}&or=(repeat.neq.none,remind_at.gte.${encodeURIComponent(since)})&order=remind_at.asc&limit=2000`,
  );
}

export async function recentLog(): Promise<ReminderLog[]> {
  return dbSelect<ReminderLog>("reminder_log", "select=*&order=sent_at.desc&limit=25");
}

export async function createReminder(body: Record<string, unknown>) {
  const s = await getSettingsRow();
  const f = reminderFields(body, s.timezone, false);
  const rows = await dbInsert<Reminder>("reminders", { ...f, status: "scheduled" });
  return rows[0];
}

export async function getReminder(id: string) {
  const rows = await dbSelect<Reminder>("reminders", `select=${FIELDS}&id=${eq(id)}`);
  if (!rows[0]) throw new ReminderError("Reminder not found.", 404);
  return rows[0];
}

const UUID = /^[0-9a-f-]{36}$/i;
export function checkId(id: string) {
  if (!UUID.test(id)) throw new ReminderError("Reminder not found.", 404);
}

/** Edit fields, or run an action: done / reopen / snooze / skip / cancel / send_now. */
export async function updateReminder(id: string, body: Record<string, unknown>) {
  checkId(id);
  const s = await getSettingsRow();
  const r = await getReminder(id);
  const now = new Date();
  const action = str(body.action, 20);
  let patch: Record<string, unknown> = {};

  const stopNag = { nag_next_at: null, nag_count: 0 };
  if (action === "done") patch = { status: "done", ...stopNag };
  else if (action === "ack") patch = { ...stopNag, ...(r.repeat === "none" ? { status: "done" } : {}) }; // done for this time
  else if (action === "cancel") patch = { status: "cancelled", ...stopNag };
  else if (action === "reopen") {
    const at = new Date(r.remind_at);
    patch = { status: "scheduled", ...stopNag, remind_at: (at > now ? at : nextAfter(at, r.repeat, s.timezone, now) || at).toISOString() };
  } else if (action === "snooze") {
    const mins = Number(body.minutes);
    if (![15, 60, 180, 1440].includes(mins)) throw new ReminderError("Unknown snooze time.");
    // For a repeating reminder this moves the whole series' time of day — the page only
    // offers snooze for one-off reminders and "Skip to next" for repeats.
    patch = { status: "scheduled", ...stopNag, remind_at: new Date(now.getTime() + mins * 60000).toISOString() };
  } else if (action === "skip") {
    const next = nextAfter(new Date(r.remind_at), r.repeat, s.timezone, new Date(Math.max(now.getTime(), new Date(r.remind_at).getTime())));
    if (!next) throw new ReminderError("This reminder doesn't repeat.");
    patch = { status: "scheduled", ...stopNag, remind_at: next.toISOString() };
  } else if (action === "coach") {
    // (Re)write the AI talking ideas, optionally in another tone.
    const tone = (COACH_TONES.find((t) => t.key === body.tone)?.key || r.coach_tone || "friendly") as CoachTone;
    let coach;
    try {
      coach = await generateCoach(r, tone);
    } catch (e) {
      throw new ReminderError(e instanceof Error ? e.message : "Couldn't get ideas.", 502);
    }
    patch = { coach, coach_tone: tone, coach_at: now.toISOString() };
  } else if (action === "send_now") {
    const results = await deliver(r, s, "Test: ");
    return { reminder: r, results };
  } else if (action) {
    throw new ReminderError("Unknown action.");
  } else {
    patch = reminderFields(body, s.timezone, true);
    // What the reminder is about changed → the old talking ideas no longer fit (the page asks for new ones).
    const about = (["type", "title", "notes", "order_ref"] as const).some((k) => k in patch && (patch[k] ?? null) !== (r[k] ?? null));
    if (about) Object.assign(patch, { coach: null, coach_at: null });
    // Editing a reminder that already went off puts it back on the schedule.
    if (patch.remind_at && (r.status === "sent" || r.status === "done")) Object.assign(patch, { status: "scheduled", ...stopNag });
    // Changing "keep reminding me" while it's already nagging: switch off, or use the new interval.
    if ("nag_minutes" in patch && r.nag_next_at && !patch.status)
      Object.assign(patch, patch.nag_minutes ? { nag_next_at: new Date(now.getTime() + Number(patch.nag_minutes) * 60000).toISOString() } : stopNag);
  }
  const rows = await dbUpdate<Reminder>("reminders", `id=${eq(id)}`, { ...patch, updated_at: now.toISOString() });
  return { reminder: rows[0] };
}

/** The "Mark done" link from an email / SMS / WhatsApp. */
export async function reminderForLink(id: string, k: string | null) {
  checkId(id);
  const s = await getSettingsRow();
  if (!secretMatches(k, doneToken(id, s.cron_secret))) throw new ReminderError("This link isn't valid any more.", 404);
  return { r: await getReminder(id), tz: s.timezone };
}
export async function markDoneByLink(id: string, k: string | null) {
  const { r } = await reminderForLink(id, k);
  const patch = r.repeat === "none" ? { status: "done" } : {};
  const rows = await dbUpdate<Reminder>("reminders", `id=${eq(id)}`, { ...patch, nag_next_at: null, nag_count: 0, updated_at: new Date().toISOString() });
  return rows[0];
}

export async function deleteReminder(id: string) {
  checkId(id);
  await dbDelete("reminders", `id=${eq(id)}`);
}

// ------------------------------------------------------------------ sending

/** Token for the "Mark done" link in messages (so it works from a phone without the admin IP). */
export function doneToken(id: string, secret: string) {
  return createHmac("sha256", secret).update(`done:${id}`).digest("base64url").slice(0, 22);
}
export const doneLink = (id: string, secret: string) => `${SITE}/r/${id}?k=${doneToken(id, secret)}`;

async function deliver(r: Reminder, s: SettingsRow, prefix = "", nagNo = 0, at?: string, mayWriteIdeas = true) {
  const channels = r.channels?.length ? r.channels : (["email"] as ChannelKey[]);
  const when = at || r.remind_at;
  // Talking ideas: write them now if they're missing (first time it goes off, not for follow-ups).
  let coach = r.coach;
  if (!coach && !nagNo && mayWriteIdeas && coachReady()) {
    try {
      coach = await generateCoach(r, (r.coach_tone || "friendly") as CoachTone, 25000);
      await dbUpdate("reminders", `id=${eq(r.id)}`, { coach, coach_tone: r.coach_tone || "friendly", coach_at: new Date().toISOString() });
    } catch (e) {
      console.error("coach generation failed", e);
    }
  }
  const opener = coach?.opening?.[0];
  const text = reminderMessage(r, s.timezone, { nagNo, at: when, nagMinutes: r.nag_minutes, doneLink: doneLink(r.id, s.cron_secret), opener });
  const emailText = coach && !nagNo ? `${text}\n\n——— Talking ideas ———\n${coachText(coach)}` : text;
  const subject = `${prefix}${nagNo ? `🔁 Still not done: ` : "⏰ "}${r.title}${r.order_ref ? ` · ${r.order_ref}` : ""} — ${fmtTime(when, s.timezone)}`;
  const results = await sendAll(channels, targetsOf(s), subject, text, emailText);
  const label = prefix + (nagNo ? `${r.title} (still not done #${nagNo + 1})` : r.title);
  await dbInsert(
    "reminder_log",
    results.map((x) => ({ reminder_id: r.id, title: label, channel: x.channel, ok: x.ok, error: x.error })),
  ).catch((e) => console.error("reminder_log insert failed", e));
  return results;
}

export async function sendTest(channel: ChannelKey) {
  const s = await getSettingsRow();
  const results = await sendAll(
    [channel],
    targetsOf(s),
    "✅ OG Shirts reminders: test message",
    "✅ Test from your OG Shirts reminders page. Reminders will arrive like this.",
  );
  await dbInsert("reminder_log", results.map((x) => ({ reminder_id: null, title: "Test message", channel: x.channel, ok: x.ok, error: x.error }))).catch(() => {});
  return results[0];
}

/** Constant-time check of the runner's secret against the one stored in the database. */
export function secretMatches(given: string | null, stored: string) {
  if (!given || !stored) return false;
  const a = Buffer.from(given),
    b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Called every minute by the database scheduler (pg_cron → /api/reminders/run).
 * Sends every reminder whose time has come, moves repeating ones to their next time,
 * and sends the daily summary once a day.
 */
export async function runDue(given: string | null) {
  const s = await getSettingsRow();
  if (!secretMatches(given, s.cron_secret)) throw new ReminderError("Not found.", 404);
  const now = new Date();
  const due = await dbSelect<Reminder>(
    "reminders",
    `select=${FIELDS}&status=eq.scheduled&remind_at=lte.${encodeURIComponent(now.toISOString())}&order=remind_at.asc&limit=40`,
  );
  let sent = 0;
  // Writing missing talking ideas takes a few seconds; only do it while there's time left in this run.
  const started = Date.now();
  for (const r of due) {
    // Claim it first (only if nobody else already moved it), so a reminder never goes out twice.
    const next = nextAfter(new Date(r.remind_at), r.repeat, s.timezone, now);
    // "Keep reminding me until done": start (or restart, for a new occurrence) the follow-ups.
    const nag = r.nag_minutes
      ? { nag_next_at: new Date(now.getTime() + r.nag_minutes * 60000).toISOString(), nag_count: 0 }
      : { nag_next_at: null, nag_count: 0 };
    const claimed = await dbUpdate<Reminder>(
      "reminders",
      `id=${eq(r.id)}&status=eq.scheduled&remind_at=eq.${encodeURIComponent(r.remind_at)}`,
      next
        ? { remind_at: next.toISOString(), last_sent_at: now.toISOString(), updated_at: now.toISOString(), ...nag }
        : { status: "sent", last_sent_at: now.toISOString(), updated_at: now.toISOString(), ...nag },
    );
    if (!claimed.length) continue;
    await deliver(r, s, "", 0, undefined, Date.now() - started < 20000);
    sent++;
  }

  // Follow-ups for reminders that went off but haven't been marked done yet.
  const nagging = await dbSelect<Reminder>(
    "reminders",
    `select=${FIELDS}&status=in.(scheduled,sent)&nag_next_at=lte.${encodeURIComponent(now.toISOString())}&order=nag_next_at.asc&limit=40`,
  );
  let followUps = 0;
  for (const r of nagging) {
    if (!r.nag_minutes || !r.nag_next_at) continue;
    const count = (r.nag_count || 0) + 1;
    const claimed = await dbUpdate<Reminder>("reminders", `id=${eq(r.id)}&nag_next_at=eq.${encodeURIComponent(r.nag_next_at)}`, {
      nag_next_at: new Date(now.getTime() + r.nag_minutes * 60000).toISOString(),
      nag_count: count, // last_sent_at stays = when this occurrence went off
    });
    if (!claimed.length) continue;
    // For repeats remind_at already points at the next occurrence, so show when it went off.
    await deliver(r, s, "", count, r.repeat === "none" ? r.remind_at : r.last_sent_at || r.remind_at);
    followUps++;
  }
  const digest = await maybeDigest(s, now);
  await dbUpdate("reminder_settings", "id=eq.1", { last_run_at: now.toISOString() }).catch(() => {});
  return { due: due.length, sent, followUps, digest };
}

async function maybeDigest(s: SettingsRow, now: Date) {
  if (!s.digest_enabled || !s.digest_channels?.length) return false;
  const lp = localParts(now, s.timezone);
  const today = ymd(lp);
  if (lp.h < s.digest_hour || s.last_digest_date === today) return false;
  const claimed = await dbUpdate(
    "reminder_settings",
    `id=eq.1&or=(last_digest_date.is.null,last_digest_date.lt.${today})`,
    { last_digest_date: today },
  );
  if (!claimed.length) return false;

  const from = zonedToUtc(lp.y, lp.m, lp.d, 0, 0, s.timezone),
    to = zonedToUtc(lp.y, lp.m, lp.d + 1, 0, 0, s.timezone);
  const all = await listReminders();
  const todays = all
    .filter((r) => r.status === "scheduled" || r.status === "sent")
    .flatMap((r) => occurrencesBetween(r, s.timezone, from, to).map((at) => ({ r, at })))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  // Earlier one-off reminders that went off but were never ticked off
  const open = all.filter((r) => r.status === "sent" && new Date(r.remind_at) < from);

  const line = (r: Reminder, at: Date) =>
    `• ${fmtTime(at, s.timezone)} — ${r.title}${r.order_ref ? ` (${r.order_ref})` : ""}${
      r.type !== "custom" && r.title !== typeInfo(r.type).label ? ` [${typeInfo(r.type).label}]` : ""
    }`;
  const lines = [`📅 OG reminders for today (${todays.length})`];
  if (todays.length) lines.push(...todays.map((x) => line(x.r, x.at)));
  else lines.push("Nothing scheduled today.");
  if (open.length) lines.push("", `Still open (${open.length}):`, ...open.slice(0, 10).map((r) => `• ${r.title}${r.order_ref ? ` (${r.order_ref})` : ""}`));
  const text = lines.join("\n");
  const results = await sendAll(s.digest_channels, targetsOf(s), `📅 Today's reminders (${todays.length})`, text);
  await dbInsert(
    "reminder_log",
    results.map((x) => ({ reminder_id: null, title: "Daily summary", channel: x.channel, ok: x.ok, error: x.error })),
  ).catch(() => {});
  return true;
}

export type { RepeatKey };
