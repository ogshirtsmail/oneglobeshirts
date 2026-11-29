import type { Metadata } from "next";
import RemindersApp from "@/components/reminders/RemindersApp";
import { isSupabaseConfigured } from "@/lib/supabase";

export const metadata: Metadata = { title: "Reminders (admin)", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminRemindersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16">
        <h1 className="text-3xl font-extrabold text-navy">Reminders</h1>
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
          The database isn't connected yet. Add <code>SUPABASE_URL</code> and <code>SUPABASE_SERVICE_ROLE_KEY</code> in Vercel → Project →
          Settings → Environment Variables, then redeploy.
        </p>
      </div>
    );
  }
  return <RemindersApp />;
}
