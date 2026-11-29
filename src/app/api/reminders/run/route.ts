import { runDue } from "@/lib/reminders";
import { handle, json } from "@/lib/reminder-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Called every minute by the Supabase scheduler (pg_cron + pg_net, see
 * supabase/migrations/0002_reminders.sql) with the secret stored in reminder_settings.
 * Not under /api/admin because the scheduler doesn't come from an admin IP.
 */
export async function POST(request: Request) {
  return handle(async () => json(await runDue(request.headers.get("x-reminder-secret"))));
}
