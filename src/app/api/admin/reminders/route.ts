import { isAllowedAdminRequest } from "@/lib/admin-access";
import { createReminder, listReminders, recentLog, settingsPayload } from "@/lib/reminders";
import { body, handle, json } from "@/lib/reminder-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everything the Reminders page needs in one go. */
export async function GET(request: Request) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  return handle(async () => {
    const [reminders, log, s] = await Promise.all([listReminders(), recentLog(), settingsPayload()]);
    return json({ reminders, log, ...s });
  });
}

export async function POST(request: Request) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  return handle(async () => json({ reminder: await createReminder(await body(request)) }, 201));
}
