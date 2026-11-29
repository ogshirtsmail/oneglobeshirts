import { isAllowedAdminRequest } from "@/lib/admin-access";
import { deleteReminder, updateReminder } from "@/lib/reminders";
import { body, handle, json } from "@/lib/reminder-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Edit a reminder, or { action: "done" | "reopen" | "snooze" | "skip" | "cancel" | "send_now" }. */
export async function PATCH(request: Request, ctx: Ctx) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  const { id } = await ctx.params;
  return handle(async () => json(await updateReminder(id, await body(request))));
}

export async function DELETE(request: Request, ctx: Ctx) {
  if (!(await isAllowedAdminRequest(request))) return json({ error: "not_found" }, 404);
  const { id } = await ctx.params;
  return handle(async () => {
    await deleteReminder(id);
    return json({ ok: true });
  });
}
