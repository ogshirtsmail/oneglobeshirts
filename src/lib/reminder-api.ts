import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "./supabase";
import { ReminderError } from "./reminders";

export const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  if (!isSupabaseConfigured()) return json({ error: "The database isn't connected (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)." }, 503);
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReminderError) return json({ error: err.message }, err.status);
    console.error("Reminders API error:", err);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    throw new ReminderError("Bad request.");
  }
}
