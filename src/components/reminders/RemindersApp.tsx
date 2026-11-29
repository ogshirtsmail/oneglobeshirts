"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CHANNELS,
  COACH_TONES,
  NAG_OPTIONS,
  REMINDER_TYPES,
  REPEATS,
  type ChannelKey,
  type ChannelStatus,
  type Coach,
  type CoachTone,
  type Reminder,
  type ReminderLog,
  type ReminderSettings,
  type RepeatKey,
  fmtTime,
  fmtWhen,
  localParts,
  nagLabel,
  occurrencesBetween,
  pad2,
  typeInfo,
  ymd,
  zonedToUtc,
} from "@/lib/reminder-types";

type Ai = { ready: boolean; model: string };
type Data = { reminders: Reminder[]; log: ReminderLog[]; settings: ReminderSettings; channels: ChannelStatus; ai: Ai };
type CoachProps = { ai: Ai; busy: boolean; onCoach: (r: Reminder, tone: CoachTone) => void; flash: (m: string) => void };
type Occ = { r: Reminder; at: Date };
type Draft = {
  id: string | null;
  type: string;
  title: string;
  notes: string;
  order_ref: string;
  date: string;
  time: string;
  repeat: RepeatKey;
  nag_minutes: number;
  channels: ChannelKey[];
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ACTION_DONE: Record<string, string> = {
  done: "Marked done.",
  ack: "Done for this time — no more follow-ups.",
  reopen: "Back on the schedule.",
  snooze: "Snoozed.",
  skip: "Skipped to the next time.",
  cancel: "Cancelled.",
};
const HOURS = Array.from({ length: 24 }, (_, h) => ({ h, label: `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}` }));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { error?: string }).error || "Something went wrong.");
  return j as T;
}

function ago(iso: string | null) {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m <= 0 ? "just now" : m === 1 ? "1 min ago" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

export default function RemindersApp() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [month, setMonth] = useState<{ y: number; m: number } | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [coachBusy, setCoachBusy] = useState<Record<string, boolean>>({});

  const tz = data?.settings.timezone || "America/Phoenix";

  const load = useCallback(async () => {
    try {
      const d = await api<Data>("/api/admin/reminders");
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load reminders.");
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  const now = new Date();
  const todayP = localParts(now, tz);
  const today = ymd(todayP);
  useEffect(() => {
    if (data && !month) {
      const p = localParts(new Date(), data.settings.timezone);
      setMonth({ y: p.y, m: p.m });
      setDay(ymd(p));
    }
  }, [data, month]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // ---------------- calendar data
  const grid = useMemo(() => {
    if (!month || !data) return null;
    const first = zonedToUtc(month.y, month.m, 1, 12, 0, tz);
    const lead = localParts(first, tz).wd;
    const start = zonedToUtc(month.y, month.m, 1 - lead, 0, 0, tz);
    const end = zonedToUtc(month.y, month.m, 1 - lead + 42, 0, 0, tz);
    const byDay = new Map<string, Occ[]>();
    for (const r of data.reminders) {
      if (r.status === "cancelled") continue;
      for (const at of occurrencesBetween(r, tz, start, end)) {
        const k = ymd(localParts(at, tz));
        const list = byDay.get(k) || [];
        list.push({ r, at });
        byDay.set(k, list);
      }
    }
    byDay.forEach((l) => l.sort((a, b) => a.at.getTime() - b.at.getTime()));
    const cells = Array.from({ length: 42 }, (_, i) => {
      const p = localParts(zonedToUtc(month.y, month.m, 1 - lead + i, 12, 0, tz), tz);
      return { key: ymd(p), d: p.d, inMonth: p.m === month.m };
    });
    return { cells, byDay };
  }, [month, data, tz]);

  const dayList = useMemo(() => {
    if (!day || !data) return [];
    const [y, m, d] = day.split("-").map(Number);
    const from = zonedToUtc(y, m, d, 0, 0, tz),
      to = zonedToUtc(y, m, d + 1, 0, 0, tz);
    return data.reminders
      .filter((r) => r.status !== "cancelled")
      .flatMap((r) => occurrencesBetween(r, tz, from, to).map((at) => ({ r, at })))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }, [day, data, tz]);

  const lists = useMemo(() => {
    const rs = data?.reminders || [];
    return {
      // went off and not ticked yet: one-offs, plus repeating ones still sending "still not done"
      wentOff: rs
        .filter((r) => r.status === "sent" || (r.status === "scheduled" && r.nag_next_at))
        .sort((a, b) => (b.last_sent_at || b.remind_at).localeCompare(a.last_sent_at || a.remind_at)),
      upcoming: rs.filter((r) => r.status === "scheduled").sort((a, b) => a.remind_at.localeCompare(b.remind_at)),
      done: rs.filter((r) => r.status === "done" || r.status === "cancelled").sort((a, b) => b.remind_at.localeCompare(a.remind_at)),
    };
  }, [data]);

  // ---------------- form
  const readyChannels = (): ChannelKey[] => {
    const ch = CHANNELS.map((c) => c.key).filter((k) => data?.channels[k]?.ready);
    return ch.length ? ch : ["email"];
  };
  const newDraft = (date?: string) => {
    const p = localParts(new Date(Date.now() + 60 * 60000), tz);
    setFormError(null);
    setDraft({
      id: null,
      type: "customer_call",
      title: "",
      notes: "",
      order_ref: "",
      date: date && date >= today ? date : ymd(p),
      time: date && date > today ? "09:00" : `${pad2(p.h)}:00`,
      repeat: "none",
      nag_minutes: 0,
      channels: readyChannels(),
    });
    if (typeof window !== "undefined") document.getElementById("reminder-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const editDraft = (r: Reminder) => {
    const p = localParts(new Date(r.remind_at), tz);
    setFormError(null);
    setDraft({
      id: r.id,
      type: r.type,
      title: r.title === typeInfo(r.type).label ? "" : r.title,
      notes: r.notes || "",
      order_ref: r.order_ref || "",
      date: ymd(p),
      time: `${pad2(p.h)}:${pad2(p.mi)}`,
      repeat: r.repeat,
      nag_minutes: r.nag_minutes || 0,
      channels: r.channels,
    });
    document.getElementById("reminder-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const setWhen = (kind: "1h" | "3h" | "tomorrow" | "monday") => {
    if (!draft) return;
    if (kind === "1h" || kind === "3h") {
      // round up to the next 5 minutes
      const ms = Date.now() + (kind === "1h" ? 60 : 180) * 60000;
      const p = localParts(new Date(Math.ceil(ms / 300000) * 300000), tz);
      setDraft({ ...draft, date: ymd(p), time: `${pad2(p.h)}:${pad2(p.mi)}` });
      return;
    }
    const add = kind === "tomorrow" ? 1 : (8 - todayP.wd) % 7 || 7;
    const p = localParts(zonedToUtc(todayP.y, todayP.m, todayP.d + add, 12, 0, tz), tz);
    setDraft({ ...draft, date: ymd(p), time: "09:00" });
  };

  const save = async () => {
    if (!draft) return;
    if (draft.type === "custom" && !draft.title.trim()) return setFormError("Write what the reminder is for.");
    if (!draft.channels.length) return setFormError("Pick at least one way to remind you.");
    setSaving(true);
    setFormError(null);
    try {
      const payload = { ...draft, id: undefined };
      const res = draft.id
        ? await api<{ reminder: Reminder }>(`/api/admin/reminders/${draft.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await api<{ reminder: Reminder }>("/api/admin/reminders", { method: "POST", body: JSON.stringify(payload) });
      // New reminder, or what it's about changed: have Claude write talking ideas in the background.
      if (data?.ai.ready && res.reminder && !res.reminder.coach) writeIdeas(res.reminder.id, undefined, true);
      flash(draft.id ? "Reminder updated." : "Reminder saved.");
      const [y, m] = draft.date.split("-").map(Number);
      setMonth({ y, m });
      setDay(draft.date);
      setDraft(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  const act = async (r: Reminder, action: string, extra: Record<string, unknown> = {}) => {
    try {
      const res = await api<{ results?: { channel: string; ok: boolean; error: string | null }[] }>(`/api/admin/reminders/${r.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action, ...extra }),
      });
      if (action === "send_now" && res.results) {
        const bad = res.results.filter((x) => !x.ok);
        flash(bad.length ? `Not sent on ${bad.map((b) => `${b.channel} (${b.error})`).join(", ")}` : "Sent to you now.");
      } else flash(ACTION_DONE[action] || "Saved.");
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't update.");
    }
  };
  // AI talking ideas (Claude)
  const writeIdeas = async (id: string, tone?: CoachTone, quiet = false) => {
    setCoachBusy((b) => ({ ...b, [id]: true }));
    try {
      const res = await api<{ reminder: Reminder }>(`/api/admin/reminders/${id}`, { method: "PATCH", body: JSON.stringify({ action: "coach", tone }) });
      setData((d) => (d ? { ...d, reminders: d.reminders.map((x) => (x.id === id ? res.reminder : x)) } : d));
      if (!quiet) flash("New talking ideas ready.");
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't get ideas.");
    } finally {
      setCoachBusy((b) => ({ ...b, [id]: false }));
    }
  };
  const onCoach = (r: Reminder, tone: CoachTone) => writeIdeas(r.id, tone);
  const coachProps = (r: Reminder): CoachProps => ({ ai: data?.ai || { ready: false, model: "" }, busy: !!coachBusy[r.id], onCoach, flash });

  const remove = async (r: Reminder) => {
    if (!confirm(`Delete the reminder “${r.title}”? This can't be undone.`)) return;
    try {
      await api(`/api/admin/reminders/${r.id}`, { method: "DELETE" });
      if (draft?.id === r.id) setDraft(null);
      flash("Deleted.");
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't delete.");
    }
  };

  if (error && !data)
    return (
      <Shell>
        <p className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>
      </Shell>
    );
  if (!data || !grid || !month)
    return (
      <Shell>
        <p className="mt-8 text-slate">Loading…</p>
      </Shell>
    );

  const runAgo = ago(data.settings.last_run_at);
  const runStale = !data.settings.last_run_at || Date.now() - new Date(data.settings.last_run_at).getTime() > 6 * 60000;
  const shiftMonth = (n: number) =>
    setMonth((cur) => (cur ? { y: cur.m + n > 12 ? cur.y + 1 : cur.m + n < 1 ? cur.y - 1 : cur.y, m: ((cur.m + n + 11) % 12) + 1 } : cur));

  return (
    <Shell onNew={() => newDraft(day || undefined)}>
      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}
      {error && <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}

      {/* status strip */}
      <div className="mt-5 flex flex-wrap items-center gap-2 text-xs">
        {CHANNELS.map((c) => {
          const st = data.channels[c.key];
          return (
            <span key={c.key} title={st.note} className={`rounded-full px-3 py-1 font-semibold ${st.ready ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
              {st.ready ? "✓" : "!"} {c.label}
              <span className="ml-1 font-normal opacity-80">{st.ready ? "ready" : "not set up"}</span>
            </span>
          );
        })}
        <span
          title={data.ai.ready ? `Talking ideas by ${data.ai.model}` : "Add GEMINI_API_KEY (free) or ANTHROPIC_API_KEY in Vercel to switch on talking ideas"}
          className={`rounded-full px-3 py-1 font-semibold ${data.ai.ready ? "bg-violet-50 text-violet-800" : "bg-amber-50 text-amber-800"}`}
        >
          ✨ Talking ideas <span className="font-normal opacity-80">{data.ai.ready ? "ready" : "not set up"}</span>
        </span>
        <span className={`rounded-full px-3 py-1 ${runStale ? "bg-red-50 font-semibold text-red-800" : "bg-mist text-slate"}`}>
          {runStale ? `⚠ Reminder checker hasn't run ${runAgo ? `since ${runAgo}` : "yet"}` : `Checked for due reminders ${runAgo}`}
        </span>
        <span className="text-slate">Times are {tz.replace("_", " ")}</span>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* ------------------------------------------------ calendar */}
        <section className="rounded-2xl border border-line bg-white p-4 sm:p-5" aria-label="Calendar">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-extrabold text-navy">
              {MONTHS[month.m - 1]} {month.y}
            </h2>
            <div className="flex items-center gap-1.5">
              <button onClick={() => shiftMonth(-1)} className="rounded-full border border-line px-3 py-1 font-semibold text-navy hover:bg-mist" aria-label="Previous month">‹</button>
              <button
                onClick={() => {
                  setMonth({ y: todayP.y, m: todayP.m });
                  setDay(today);
                }}
                className="rounded-full border border-line px-3 py-1 text-sm font-semibold text-navy hover:bg-mist"
              >
                Today
              </button>
              <button onClick={() => shiftMonth(1)} className="rounded-full border border-line px-3 py-1 font-semibold text-navy hover:bg-mist" aria-label="Next month">›</button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-7 text-center text-[11px] font-bold uppercase tracking-wider text-slate">
            {WEEKDAYS.map((w) => (
              <div key={w} className="pb-2">{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-line bg-line [gap:1px]">
            {grid.cells.map((c) => {
              const items = grid.byDay.get(c.key) || [];
              const sel = c.key === day,
                isToday = c.key === today;
              return (
                <button
                  key={c.key}
                  onClick={() => setDay(c.key)}
                  onDoubleClick={() => newDraft(c.key)}
                  className={`flex min-h-[64px] flex-col items-stretch gap-0.5 p-1 text-left align-top sm:min-h-[92px] sm:p-1.5 ${
                    c.inMonth ? "bg-white" : "bg-mist/70 text-slate/60"
                  } ${sel ? "outline outline-2 -outline-offset-2 outline-brand" : "hover:bg-brand/5"}`}
                  aria-label={`${c.key}${items.length ? `, ${items.length} reminders` : ""}`}
                  aria-pressed={sel}
                >
                  <span className={`mb-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${isToday ? "bg-brand text-white" : ""}`}>{c.d}</span>
                  {/* phones: dots; larger screens: chips */}
                  <span className="flex flex-wrap gap-0.5 sm:hidden">
                    {items.slice(0, 4).map((o, i) => (
                      <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: typeInfo(o.r.type).color, opacity: o.r.status === "done" ? 0.35 : 1 }} />
                    ))}
                  </span>
                  <span className="hidden flex-col gap-0.5 sm:flex">
                    {items.slice(0, 3).map((o, i) => (
                      <span
                        key={i}
                        className={`truncate rounded px-1 py-px text-[11px] font-semibold leading-tight text-white ${o.r.status === "done" ? "line-through opacity-40" : ""}`}
                        style={{ background: typeInfo(o.r.type).color }}
                        title={`${fmtTime(o.at, tz)} ${o.r.title}`}
                      >
                        {fmtTime(o.at, tz).replace(":00", "").replace(" ", "").toLowerCase()} {o.r.title}
                      </span>
                    ))}
                    {items.length > 3 && <span className="px-1 text-[11px] font-semibold text-slate">+{items.length - 3} more</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-slate">Click a day to see it below · double-click a day to add a reminder on it.</p>

          {/* selected day */}
          {day && (
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-bold text-navy">
                  {fmtWhen(zonedToUtc(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8, 10), 12, 0, tz), tz, { hour: undefined, minute: undefined, weekday: "long", month: "long" })}
                  {day === today && <span className="ml-2 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-bold text-brand">Today</span>}
                </h3>
                <button onClick={() => newDraft(day)} className="rounded-full bg-brand px-4 py-1.5 text-sm font-bold text-white hover:bg-brand-dark">+ Add on this day</button>
              </div>
              {dayList.length ? (
                <ul className="mt-3 divide-y divide-line">
                  {dayList.map((o, i) => (
                    <ReminderItem key={o.r.id + i} r={o.r} at={o.at} tz={tz} onEdit={editDraft} onAct={act} onDelete={remove} coach={coachProps(o.r)} />
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-slate">Nothing on this day.</p>
              )}
            </div>
          )}
        </section>

        {/* ------------------------------------------------ form + lists */}
        <div className="flex flex-col gap-6">
          <section id="reminder-form" className="scroll-mt-24 rounded-2xl border border-line bg-white p-4 sm:p-5" aria-label="Reminder form">
            {!draft ? (
              <div className="text-center">
                <p className="text-sm text-slate">Set a reminder for a call, a design, the India team or anything else.</p>
                <button onClick={() => newDraft(day || undefined)} className="mt-3 rounded-full bg-brand px-5 py-2 font-bold text-white hover:bg-brand-dark">+ New reminder</button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
                className="flex flex-col gap-3 text-sm"
              >
                <h2 className="text-lg font-extrabold text-navy">{draft.id ? "Edit reminder" : "New reminder"}</h2>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  Type
                  <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })} className="rounded-lg border border-line px-3 py-2 font-normal">
                    {REMINDER_TYPES.map((t) => (
                      <option key={t.key} value={t.key}>{t.label}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  {draft.type === "custom" ? "What should I remind you about?" : "Reminder text (optional)"}
                  <input
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    maxLength={200}
                    required={draft.type === "custom"}
                    placeholder={draft.type === "custom" ? "e.g. Order more polo fabric" : `e.g. ${typeInfo(draft.type).label} – Riverside Cricket Club`}
                    className="rounded-lg border border-line px-3 py-2 font-normal"
                  />
                </label>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  Order no. / customer (optional)
                  <input value={draft.order_ref} onChange={(e) => setDraft({ ...draft, order_ref: e.target.value })} maxLength={120} placeholder="e.g. OG-1042 or John Smith" className="rounded-lg border border-line px-3 py-2 font-normal" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 font-semibold text-navy">
                    Date
                    <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} required className="rounded-lg border border-line px-2 py-2 font-normal" />
                  </label>
                  <label className="flex flex-col gap-1 font-semibold text-navy">
                    Time
                    <input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} required className="rounded-lg border border-line px-2 py-2 font-normal" />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {([["1h", "In 1 hour"], ["3h", "In 3 hours"], ["tomorrow", "Tomorrow 9 AM"], ["monday", "Next Monday 9 AM"]] as const).map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setWhen(k)} className="rounded-full border border-line px-2.5 py-1 font-semibold text-navy hover:bg-mist">{l}</button>
                  ))}
                </div>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  Repeat
                  <select value={draft.repeat} onChange={(e) => setDraft({ ...draft, repeat: e.target.value as RepeatKey })} className="rounded-lg border border-line px-3 py-2 font-normal">
                    {REPEATS.map((r) => (
                      <option key={r.key} value={r.key}>{r.label}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  Keep reminding me until I mark it done
                  <select value={draft.nag_minutes} onChange={(e) => setDraft({ ...draft, nag_minutes: +e.target.value })} className="rounded-lg border border-line px-3 py-2 font-normal">
                    {NAG_OPTIONS.map((o) => (
                      <option key={o.minutes} value={o.minutes}>{o.label}</option>
                    ))}
                  </select>
                  {draft.nag_minutes > 0 && (
                    <span className="text-xs font-normal text-slate">
                      After it goes off, you'll get it again {nagLabel(draft.nag_minutes)} — tap “Mark done” in the message or tick it here to stop.
                    </span>
                  )}
                </label>
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 font-semibold text-navy">Remind me by</legend>
                  <div className="flex flex-wrap gap-3">
                    {CHANNELS.map((c) => (
                      <label key={c.key} className="flex items-center gap-1.5" title={data.channels[c.key].note}>
                        <input
                          type="checkbox"
                          checked={draft.channels.includes(c.key)}
                          onChange={(e) => setDraft({ ...draft, channels: e.target.checked ? [...draft.channels, c.key] : draft.channels.filter((x) => x !== c.key) })}
                        />
                        {c.label}
                        {!data.channels[c.key].ready && <span className="text-[11px] font-semibold text-amber-700">(not set up)</span>}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="flex flex-col gap-1 font-semibold text-navy">
                  Notes (optional)
                  <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={3} maxLength={2000} placeholder="Phone number, what to ask, design details…" className="rounded-lg border border-line px-3 py-2 font-normal" />
                </label>
                {formError && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-800">{formError}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={saving} className="rounded-full bg-brand px-5 py-2 font-bold text-white hover:bg-brand-dark disabled:opacity-60">
                    {saving ? "Saving…" : draft.id ? "Save changes" : "Save reminder"}
                  </button>
                  <button type="button" onClick={() => setDraft(null)} className="rounded-full border border-line px-5 py-2 font-semibold text-navy hover:bg-mist">Cancel</button>
                </div>
              </form>
            )}
          </section>

          {lists.wentOff.length > 0 && (
            <section className="rounded-2xl border border-amber-300 bg-amber-50/60 p-4 sm:p-5" aria-label="Went off">
              <h2 className="text-lg font-extrabold text-navy">Went off — tick when done ({lists.wentOff.length})</h2>
              <ul className="mt-2 divide-y divide-amber-200">
                {lists.wentOff.map((r) => (
                  <ReminderItem
                    key={r.id}
                    r={r}
                    // a repeating reminder has already moved on to its next time — show when this one went off
                    at={new Date(r.repeat !== "none" && r.last_sent_at ? r.last_sent_at : r.remind_at)}
                    tz={tz}
                    showDate
                    onEdit={editDraft}
                    onAct={act}
                    onDelete={remove}
                    coach={coachProps(r)}
                  />
                ))}
              </ul>
            </section>
          )}

          <section className="rounded-2xl border border-line bg-white p-4 sm:p-5" aria-label="Upcoming">
            <h2 className="text-lg font-extrabold text-navy">Upcoming ({lists.upcoming.length})</h2>
            {lists.upcoming.length ? (
              <ul className="mt-2 divide-y divide-line">
                {lists.upcoming.slice(0, 30).map((r) => (
                  <ReminderItem key={r.id} r={r} at={new Date(r.remind_at)} tz={tz} showDate onEdit={editDraft} onAct={act} onDelete={remove} coach={coachProps(r)} />
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate">No upcoming reminders.</p>
            )}
            {lists.done.length > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <button onClick={() => setShowDone(!showDone)} className="text-sm font-semibold text-brand">
                  {showDone ? "Hide" : "Show"} done ({lists.done.length})
                </button>
                {showDone && (
                  <ul className="mt-2 divide-y divide-line">
                    {lists.done.slice(0, 50).map((r) => (
                      <ReminderItem key={r.id} r={r} at={new Date(r.remind_at)} tz={tz} showDate onEdit={editDraft} onAct={act} onDelete={remove} coach={coachProps(r)} />
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      <SettingsPanel data={data} onSaved={(d) => setData({ ...data, ...d })} flash={flash} />

      <section className="mt-6 rounded-2xl border border-line bg-white p-4 sm:p-5" aria-label="Recent messages">
        <h2 className="text-lg font-extrabold text-navy">Recent messages sent to you</h2>
        {data.log.length ? (
          <ul className="mt-2 divide-y divide-line text-sm">
            {data.log.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                <span className={`font-bold ${l.ok ? "text-emerald-700" : "text-red-700"}`}>{l.ok ? "✓" : "✗"}</span>
                <span className="w-20 text-xs font-semibold uppercase text-slate">{l.channel}</span>
                <span className="font-semibold text-navy">{l.title}</span>
                <span className="text-xs text-slate">{fmtWhen(l.sent_at, tz)}</span>
                {l.error && <span className="w-full text-xs text-red-700">{l.error}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate">Nothing sent yet.</p>
        )}
      </section>
    </Shell>
  );
}

function Shell({ children, onNew }: { children: ReactNode; onNew?: () => void }) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-brand">Admin</p>
          <h1 className="text-3xl font-extrabold tracking-tight text-navy">Reminders</h1>
          <p className="mt-1 text-sm text-slate">Calls, designs, the India team, follow-ups — get an email, SMS or WhatsApp when it's time.</p>
        </div>
        {onNew && (
          <button onClick={onNew} className="rounded-full bg-brand px-5 py-2.5 font-bold text-white shadow-sm hover:bg-brand-dark">+ New reminder</button>
        )}
      </div>
      {children}
    </div>
  );
}

function ReminderItem({
  r,
  at,
  tz,
  showDate,
  onEdit,
  onAct,
  onDelete,
  coach,
}: {
  r: Reminder;
  at: Date;
  tz: string;
  showDate?: boolean;
  onEdit: (r: Reminder) => void;
  onAct: (r: Reminder, action: string, extra?: Record<string, unknown>) => void;
  onDelete: (r: Reminder) => void;
  coach: CoachProps;
}) {
  const t = typeInfo(r.type);
  const [showIdeas, setShowIdeas] = useState(false);
  const closed = r.status === "done" || r.status === "cancelled";
  const btn = "rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-navy hover:bg-mist";
  return (
    <li className="flex gap-3 py-3">
      <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ background: t.color, opacity: closed ? 0.4 : 1 }} />
      <div className="min-w-0 flex-1">
        <p className={`font-semibold text-navy ${closed ? "line-through opacity-60" : ""}`}>
          {showDate ? fmtWhen(at, tz) : fmtTime(at, tz)} · {r.title}
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate">
          {r.title !== t.label && <span>{t.label}</span>}
          {r.order_ref && <span className="font-semibold text-brand">{r.order_ref}</span>}
          {r.repeat !== "none" && <span>↻ {REPEATS.find((x) => x.key === r.repeat)?.label}</span>}
          {r.nag_minutes ? <span>🔁 {nagLabel(r.nag_minutes)}</span> : null}
          <span>{r.channels.map((c) => CHANNELS.find((x) => x.key === c)?.label).join(" · ")}</span>
          {r.status === "sent" && !r.nag_next_at && <span className="font-semibold text-amber-700">went off {r.last_sent_at ? fmtWhen(r.last_sent_at, tz) : ""}</span>}
          {r.nag_next_at && (
            <span className="font-semibold text-red-700">
              not done yet{r.nag_count ? ` · sent ${r.nag_count + 1} times` : ""} · next {fmtTime(r.nag_next_at, tz)}
            </span>
          )}
          {r.status === "cancelled" && <span>cancelled</span>}
        </p>
        {r.notes && <p className="mt-1 whitespace-pre-line text-xs text-ink/80">{r.notes}</p>}
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            className={`${btn} border-violet-300 text-violet-800 ${showIdeas ? "bg-violet-50" : ""}`}
            onClick={() => setShowIdeas(!showIdeas)}
            aria-expanded={showIdeas}
          >
            💬 {showIdeas ? "Hide ideas" : "Talking ideas"}
            {coach.busy && " …"}
          </button>
          {!closed && r.repeat !== "none" && r.nag_next_at && (
            <button className={`${btn} border-emerald-300 text-emerald-800`} onClick={() => onAct(r, "ack")}>✓ Done for this time</button>
          )}
          {!closed && (
            <button className={`${btn} border-emerald-300 text-emerald-800`} onClick={() => onAct(r, "done")}>
              ✓ {r.repeat === "none" ? "Done" : "Stop repeating"}
            </button>
          )}
          {!closed && r.repeat === "none" && (
            <select
              className={btn}
              value=""
              aria-label="Snooze"
              onChange={(e) => e.target.value && onAct(r, "snooze", { minutes: +e.target.value })}
            >
              <option value="">Snooze…</option>
              <option value="15">15 minutes</option>
              <option value="60">1 hour</option>
              <option value="180">3 hours</option>
              <option value="1440">1 day</option>
            </select>
          )}
          {!closed && r.repeat !== "none" && (
            <button className={btn} onClick={() => onAct(r, "skip")}>Skip to next</button>
          )}
          {closed && (
            <button className={btn} onClick={() => onAct(r, "reopen")}>Reopen</button>
          )}
          <button className={btn} onClick={() => onEdit(r)}>Edit</button>
          <button className={btn} onClick={() => onAct(r, "send_now")} title="Send this reminder to you right now (doesn't change its schedule)">Send me now</button>
          <button className={`${btn} text-red-700`} onClick={() => onDelete(r)}>Delete</button>
        </div>
        {showIdeas && <CoachPanel r={r} {...coach} />}
      </div>
    </li>
  );
}

function CopyBtn({ text, flash, label = "Copy" }: { text: string; flash: (m: string) => void; label?: string }) {
  return (
    <button
      type="button"
      className="rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-semibold text-navy hover:bg-mist"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          flash("Copied.");
        } catch {
          flash("Couldn't copy — select the text and copy it.");
        }
      }}
    >
      {label}
    </button>
  );
}

function CoachPanel({ r, ai, busy, onCoach, flash }: { r: Reminder } & CoachProps) {
  const [tone, setTone] = useState<CoachTone>(r.coach_tone || "friendly");
  const c: Coach | null = r.coach;
  const link = "rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-semibold text-navy hover:bg-mist";
  const toneRow = (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="flex items-center gap-1.5 font-semibold text-navy">
        Tone
        <select value={tone} onChange={(e) => setTone(e.target.value as CoachTone)} className="rounded-lg border border-line bg-white px-2 py-1 font-normal">
          {COACH_TONES.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={busy || !ai.ready}
        onClick={() => onCoach(r, tone)}
        className="rounded-full bg-violet-700 px-3 py-1 font-bold text-white hover:bg-violet-800 disabled:opacity-50"
      >
        {busy ? "Writing ideas…" : c ? "✨ Rewrite ideas" : "✨ Get talking ideas"}
      </button>
    </div>
  );
  const List = ({ title, items, copy }: { title: string; items: string[]; copy?: boolean }) =>
    items.length ? (
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-violet-800">{title}</h4>
        <ul className="mt-1 space-y-1">
          {items.map((x, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5 text-violet-500">•</span>
              <span className="flex-1">{x}</span>
              {copy && <CopyBtn text={x} flash={flash} />}
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  return (
    <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50/50 p-3 text-sm text-ink sm:p-4">
      {!ai.ready && !c && (
        <p className="text-xs text-amber-800">
          Talking ideas need an AI key. Add a free Google Gemini key as <code>GEMINI_API_KEY</code> (or a Claude key as <code>ANTHROPIC_API_KEY</code>) in
          Vercel → Project → Settings → Environment Variables and redeploy — the setup steps are at the bottom of this page.
        </p>
      )}
      {busy && !c && <p className="animate-pulse text-violet-800">Writing talking ideas…</p>}
      {c && (
        <div className="space-y-4">
          <p className="font-semibold text-navy">🎯 {c.goal}</p>
          <List title="How to start" items={c.opening} copy />
          <List title="What to say" items={c.talking_points} />
          <List title="Questions to ask" items={c.questions} />
          {c.if_they_say.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-violet-800">If they say…</h4>
              <ul className="mt-1 space-y-2">
                {c.if_they_say.map((x, i) => (
                  <li key={i}>
                    <span className="italic text-slate">“{x.they_say}”</span>
                    <br />→ {x.you_say}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <List title="Close with" items={c.closing} />
          {c.vocabulary.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-violet-800">Useful words &amp; phrases</h4>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {c.vocabulary.map((v, i) => (
                  <div key={i} className="rounded-lg border border-violet-100 bg-white p-2">
                    <p className="font-bold text-navy">{v.phrase}</p>
                    <p className="text-xs text-slate">{v.meaning}</p>
                    <p className="mt-1 text-xs italic">“{v.example}”</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {c.sms.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-violet-800">Text message (SMS)</h4>
              <div className="mt-1 space-y-2">
                {c.sms.map((m, i) => (
                  <div key={i} className="rounded-lg border border-violet-100 bg-white p-2">
                    <p className="whitespace-pre-line">{m}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <CopyBtn text={m} flash={flash} />
                      <a className={link} href={`sms:?&body=${encodeURIComponent(m)}`}>Open in Messages</a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {c.whatsapp && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-violet-800">WhatsApp</h4>
              <div className="mt-1 rounded-lg border border-violet-100 bg-white p-2">
                <p className="whitespace-pre-line">{c.whatsapp}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <CopyBtn text={c.whatsapp} flash={flash} />
                  <a className={link} href={`https://wa.me/?text=${encodeURIComponent(c.whatsapp)}`} target="_blank" rel="noopener noreferrer">
                    Open in WhatsApp
                  </a>
                </div>
              </div>
            </div>
          )}
          <List title="Tips" items={c.tips} />
          <p className="text-[11px] text-slate">Written by AI{ai.model ? ` (${ai.model})` : ""} — check names, dates and prices before you send.</p>
        </div>
      )}
      <div className={c ? "mt-4 border-t border-violet-200 pt-3" : "mt-2"}>{toneRow}</div>
    </div>
  );
}

function SettingsPanel({
  data,
  onSaved,
  flash,
}: {
  data: Data;
  onSaved: (d: Pick<Data, "settings" | "channels">) => void;
  flash: (m: string) => void;
}) {
  const s = data.settings;
  const [f, setF] = useState({
    email_to: s.email_to || "",
    sms_to: s.sms_to || "",
    whatsapp_to: s.whatsapp_to || "",
    callmebot_key: "",
    digest_enabled: s.digest_enabled,
    digest_hour: s.digest_hour,
    digest_channels: s.digest_channels,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const save = async (extra: Record<string, unknown> = {}) => {
    setBusy("save");
    setErr(null);
    try {
      const d = await api<Pick<Data, "settings" | "channels">>("/api/admin/reminders/settings", { method: "PUT", body: JSON.stringify({ ...f, ...extra }) });
      onSaved(d);
      setF((x) => ({ ...x, callmebot_key: "" }));
      flash("Settings saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(null);
    }
  };
  const test = async (ch: ChannelKey) => {
    setBusy(ch);
    try {
      const r = await api<{ result: { ok: boolean; error: string | null } }>("/api/admin/reminders/settings", { method: "POST", body: JSON.stringify({ test: ch }) });
      flash(r.result.ok ? `Test ${ch} sent — check your phone / inbox.` : `Test ${ch} failed: ${r.result.error}`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Test failed.");
    } finally {
      setBusy(null);
    }
  };
  const input = "rounded-lg border border-line px-3 py-2 font-normal";

  return (
    <section className="mt-6 rounded-2xl border border-line bg-white p-4 sm:p-5" aria-label="Where reminders go">
      <h2 className="text-lg font-extrabold text-navy">Where to send your reminders</h2>
      <p className="mt-1 text-sm text-slate">Phone numbers need the country code, e.g. +1 602 555 0123 or +91 98765 43210.</p>
      <div className="mt-4 grid gap-4 text-sm md:grid-cols-3">
        {(
          [
            ["email", "Email address", "email_to", "email", "you@example.com"],
            ["sms", "Mobile number for SMS", "sms_to", "tel", "+1 602 555 0123"],
            ["whatsapp", "WhatsApp number", "whatsapp_to", "tel", "+1 602 555 0123"],
          ] as const
        ).map(([ch, label, key, type, ph]) => (
          <div key={ch} className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 font-semibold text-navy">
              {label}
              <input type={type} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} placeholder={ph} className={input} />
            </label>
            <p className={`text-xs ${data.channels[ch].ready ? "text-emerald-700" : "text-amber-700"}`}>
              {data.channels[ch].ready ? "✓ " : "! "}
              {data.channels[ch].note}
            </p>
            <button type="button" disabled={!!busy || !data.channels[ch].ready} onClick={() => test(ch)} className="self-start rounded-full border border-line px-3 py-1 text-xs font-semibold text-navy hover:bg-mist disabled:opacity-50">
              {busy === ch ? "Sending…" : "Send test"}
            </button>
          </div>
        ))}
      </div>

      <div className="mt-5 grid gap-4 border-t border-line pt-4 text-sm md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="flex flex-col gap-1 font-semibold text-navy">
            CallMeBot WhatsApp API key {s.callmebot_key_set && <span className="text-xs font-normal text-emerald-700">(saved — leave blank to keep)</span>}
            <input type="password" autoComplete="off" value={f.callmebot_key} onChange={(e) => setF({ ...f, callmebot_key: e.target.value })} placeholder={s.callmebot_key_set ? "••••••" : "Free key for WhatsApp to yourself"} className={input} />
          </label>
          {s.callmebot_key_set && (
            <button type="button" onClick={() => save({ callmebot_key: "__clear__" })} className="self-start text-xs font-semibold text-red-700">Remove saved key</button>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 font-semibold text-navy">
            <input type="checkbox" checked={f.digest_enabled} onChange={(e) => setF({ ...f, digest_enabled: e.target.checked })} />
            Daily summary of today's reminders
          </label>
          <div className="flex flex-wrap items-center gap-2">
            at
            <select value={f.digest_hour} onChange={(e) => setF({ ...f, digest_hour: +e.target.value })} className="rounded-lg border border-line px-2 py-1.5" disabled={!f.digest_enabled}>
              {HOURS.map((h) => (
                <option key={h.h} value={h.h}>{h.label}</option>
              ))}
            </select>
            by
            {CHANNELS.map((c) => (
              <label key={c.key} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  disabled={!f.digest_enabled}
                  checked={f.digest_channels.includes(c.key)}
                  onChange={(e) => setF({ ...f, digest_channels: e.target.checked ? [...f.digest_channels, c.key] : f.digest_channels.filter((x) => x !== c.key) })}
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>
      </div>
      {err && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>}
      <button onClick={() => save()} disabled={!!busy} className="mt-4 rounded-full bg-brand px-5 py-2 text-sm font-bold text-white hover:bg-brand-dark disabled:opacity-60">
        {busy === "save" ? "Saving…" : "Save settings"}
      </button>

      <details className="mt-5 rounded-xl bg-mist p-4 text-sm text-ink">
        <summary className="cursor-pointer font-bold text-navy">How to switch on SMS and WhatsApp</summary>
        <div className="mt-3 space-y-3 leading-relaxed">
          <p>
            <strong>WhatsApp (free, easiest): CallMeBot.</strong> Save the number <strong>+34 644 66 32 62</strong> in your phone, then send it the
            WhatsApp message <code>I allow callmebot to send me messages</code>. It replies with your API key — paste it above with your WhatsApp
            number and press Save, then “Send test”.
          </p>
          <p>
            <strong>SMS (and WhatsApp, paid): Twilio.</strong> Create a Twilio account, buy a phone number, and add these in Vercel → Project → Settings →
            Environment Variables: <code>TWILIO_ACCOUNT_SID</code>, <code>TWILIO_AUTH_TOKEN</code>, <code>TWILIO_SMS_FROM</code> (your Twilio number,
            e.g. +16025550100). For WhatsApp through Twilio also add <code>TWILIO_WHATSAPP_FROM</code>. Then redeploy the latest deployment. US numbers
            may need Twilio's A2P/toll-free registration before texts are delivered.
          </p>
          <p>
            <strong>Email</strong> uses the Gmail account the site already sends from.
          </p>
          <p>
            <strong>Talking ideas (AI) — free with Google Gemini.</strong> Sign in at aistudio.google.com with a Google account, click “Get API key”,
            create a key, and add it in Vercel as <code>GEMINI_API_KEY</code>, then redeploy. Google's free tier may use what you send to improve its
            products, so keep private details out of reminder notes.
          </p>
          <p>
            <strong>Or Claude (paid, often better English):</strong> create a key at console.anthropic.com and add it as <code>ANTHROPIC_API_KEY</code>.
            If both keys are set, Claude is used (add <code>AI_PROVIDER</code> = <code>gemini</code> to keep using Gemini). New reminders get ideas
            automatically, the opening line is added to your SMS / WhatsApp reminder, and the full guide comes in the reminder email.
          </p>
        </div>
      </details>
    </section>
  );
}
