import nodemailer from "nodemailer";
import { site } from "./site";
import type { ChannelKey, ChannelStatus } from "./reminder-types";

/**
 * Sends reminder alerts to the admin.
 *
 *  Email     Gmail account already used by the site (SMTP_USER / SMTP_PASS).
 *  SMS       Twilio: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM (a Twilio number,
 *            or TWILIO_MESSAGING_SERVICE_SID).
 *  WhatsApp  Either CallMeBot (free, for messaging yourself — the API key is saved on the
 *            Reminders page) or Twilio with TWILIO_WHATSAPP_FROM (e.g. +14155238886).
 */

export type SendTargets = {
  email_to: string | null;
  sms_to: string | null;
  whatsapp_to: string | null;
  callmebot_key: string | null;
};

const SITE = (process.env.SITE_URL || "https://ogshirtsusa.com").replace(/\/$/, "");

const twilioReady = () => Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
const smsFromReady = () => Boolean(process.env.TWILIO_SMS_FROM || process.env.TWILIO_MESSAGING_SERVICE_SID);

export function channelStatus(t: SendTargets): ChannelStatus {
  const emailOk = Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
  const sms = !t.sms_to
    ? { ready: false, note: "Add your mobile number below." }
    : !twilioReady() || !smsFromReady()
      ? { ready: false, note: "Needs a Twilio account (see setup steps)." }
      : { ready: true, note: `To ${t.sms_to} via Twilio` };
  const wa = !t.whatsapp_to
    ? { ready: false, note: "Add your WhatsApp number below." }
    : t.callmebot_key
      ? { ready: true, note: `To ${t.whatsapp_to} via CallMeBot` }
      : twilioReady() && process.env.TWILIO_WHATSAPP_FROM
        ? { ready: true, note: `To ${t.whatsapp_to} via Twilio` }
        : { ready: false, note: "Needs a CallMeBot key or Twilio WhatsApp (see setup steps)." };
  return {
    email: !emailOk
      ? { ready: false, note: "SMTP_USER / SMTP_PASS aren't set in Vercel." }
      : !t.email_to
        ? { ready: false, note: "Add your email address below." }
        : { ready: true, note: `To ${t.email_to}` },
    sms,
    whatsapp: wa,
  };
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendEmail(to: string, subject: string, text: string, heading?: string) {
  const user = process.env.SMTP_USER,
    pass = process.env.SMTP_PASS;
  if (!user || !pass) throw new Error("Email isn't set up (SMTP_USER / SMTP_PASS).");
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 587, secure: false, requireTLS: true, auth: { user, pass } });
  const link = `${SITE}/admin/reminders`;
  await t.sendMail({
    from: `"${site.name} reminders" <${user}>`,
    to,
    subject,
    text: `${text}\n\nOpen reminders: ${link}`,
    html: `<div style="font-family:Arial,sans-serif;color:#14213d;max-width:560px">
<p style="font-size:13px;color:#5b677a;margin:0 0 4px">${esc(site.name)} · Reminders</p>
<h2 style="margin:0 0 12px">${esc(heading || subject)}</h2>
${text
  .split("\n")
  .map((l) => `<p style="margin:0 0 8px;line-height:1.5">${esc(l)}</p>`)
  .join("")}
<p style="margin-top:16px"><a href="${link}" style="display:inline-block;background:#265ca0;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px;font-weight:bold">Open reminders</a></p>
</div>`,
  });
}

async function twilioSend(to: string, from: { From?: string; MessagingServiceSid?: string }, body: string) {
  const sid = process.env.TWILIO_ACCOUNT_SID!,
    token = process.env.TWILIO_AUTH_TOKEN!;
  const form = new URLSearchParams({ To: to, Body: body.slice(0, 1500) });
  if (from.MessagingServiceSid) form.set("MessagingServiceSid", from.MessagingServiceSid);
  else if (from.From) form.set("From", from.From);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form,
    cache: "no-store",
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
    throw new Error(`Twilio ${res.status}${j.code ? ` (${j.code})` : ""}: ${j.message || "send failed"}`);
  }
}

export async function sendSms(to: string, body: string) {
  if (!twilioReady() || !smsFromReady()) throw new Error("SMS isn't set up (Twilio settings missing).");
  const ms = process.env.TWILIO_MESSAGING_SERVICE_SID;
  await twilioSend(to, ms ? { MessagingServiceSid: ms } : { From: process.env.TWILIO_SMS_FROM }, body);
}

export async function sendWhatsApp(to: string, body: string, callmebotKey: string | null) {
  if (callmebotKey) {
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(to)}&text=${encodeURIComponent(
      body.slice(0, 1000),
    )}&apikey=${encodeURIComponent(callmebotKey)}`;
    const res = await fetch(url, { cache: "no-store" });
    const text = await res.text().catch(() => "");
    if (!res.ok || /error|invalid|not\s+active/i.test(text.slice(0, 400)))
      throw new Error(`CallMeBot ${res.status}: ${text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)}`);
    return;
  }
  const from = process.env.TWILIO_WHATSAPP_FROM;
  if (!twilioReady() || !from) throw new Error("WhatsApp isn't set up (CallMeBot key or Twilio WhatsApp).");
  await twilioSend(`whatsapp:${to}`, { From: `whatsapp:${from.replace(/^whatsapp:/, "")}` }, body);
}

/** Sends `text` on each channel; never throws. Returns one result per channel. */
export async function sendAll(
  channels: ChannelKey[],
  targets: SendTargets,
  subject: string,
  text: string,
  emailText?: string, // longer version for email (e.g. with the full talking guide)
): Promise<{ channel: ChannelKey; ok: boolean; error: string | null }[]> {
  const out: { channel: ChannelKey; ok: boolean; error: string | null }[] = [];
  for (const ch of channels) {
    try {
      if (ch === "email") {
        if (!targets.email_to) throw new Error("No email address saved.");
        await sendEmail(targets.email_to, subject, emailText ?? text);
      } else if (ch === "sms") {
        if (!targets.sms_to) throw new Error("No SMS number saved.");
        await sendSms(targets.sms_to, text);
      } else if (ch === "whatsapp") {
        if (!targets.whatsapp_to) throw new Error("No WhatsApp number saved.");
        await sendWhatsApp(targets.whatsapp_to, text, targets.callmebot_key);
      }
      out.push({ channel: ch, ok: true, error: null });
    } catch (e) {
      out.push({ channel: ch, ok: false, error: e instanceof Error ? e.message.slice(0, 300) : "Failed" });
    }
  }
  return out;
}
