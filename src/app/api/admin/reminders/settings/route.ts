import { isAllowedAdminRequest } from "@/lib/admin-access";
import { saveSettings, sendTest } from "@/lib/reminders";
import { body, handle, json } from "@/lib/reminder-api";
import { CHANNELS, type ChannelKey } from "@/lib/reminder-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Save where reminders go (email, SMS number, WhatsApp number, daily summary). */
export async function PUT(request: Request) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  return handle(async () => json(await saveSettings(await body(request))));
}

/** { test: "email" | "sms" | "whatsapp" } sends a test message on that channel. */
export async function POST(request: Request) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  return handle(async () => {
    const b = await body(request);
    const ch = CHANNELS.find((c) => c.key === b.test)?.key as ChannelKey | undefined;
    if (!ch) return json({ error: "Pick a channel to test." }, 400);
    return json({ result: await sendTest(ch) });
  });
}
