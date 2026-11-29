import { ReminderError, markDoneByLink, reminderForLink } from "@/lib/reminders";
import { isSupabaseConfigured } from "@/lib/supabase";
import { fmtWhen, nagLabel, typeInfo } from "@/lib/reminder-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Mark done" link sent in reminder emails / SMS / WhatsApp: /r/<id>?k=<token>.
 * GET only shows the reminder and a button (link previews in WhatsApp etc. open links
 * by themselves, so opening the link must not change anything); the button POSTs.
 */
type Ctx = { params: Promise<{ id: string }> };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)} · OG Shirts</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f7fb;color:#14213d}
main{max-width:440px;margin:40px auto;padding:24px;background:#fff;border:1px solid #dce3ed;border-radius:18px}
.k{font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#265ca0;margin:0}
h1{font-size:22px;margin:6px 0 10px}p{line-height:1.5;margin:0 0 10px}.m{color:#5b677a;font-size:14px}
button,a.b{display:block;width:100%;box-sizing:border-box;text-align:center;border:0;border-radius:999px;padding:14px;font-size:17px;font-weight:700;cursor:pointer;text-decoration:none;margin-top:14px}
button{background:#1b7a43;color:#fff}a.b{background:#fff;color:#265ca0;border:1px solid #dce3ed}
.ok{background:#eefaf1;border:1px solid #b7e4c4;color:#1d6b35;border-radius:12px;padding:12px}</style></head>
<body><main><p class="k">OG Shirts · Reminder</p>${body}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );
}

async function guard(fn: () => Promise<Response>) {
  if (!isSupabaseConfigured()) return page("Not available", "<h1>Not available</h1>", 503);
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ReminderError) return page("Link not valid", `<h1>Link not valid</h1><p class="m">${esc(e.message)}</p>`, e.status);
    console.error("reminder link error", e);
    return page("Error", "<h1>Something went wrong</h1><p class='m'>Please try again.</p>", 500);
  }
}

export async function GET(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const k = new URL(request.url).searchParams.get("k");
  return guard(async () => {
    const { r, tz } = await reminderForLink(id, k);
    const t = typeInfo(r.type);
    const info = `<h1>${esc(r.title)}</h1>
<p class="m">${esc(t.label)}${r.order_ref ? ` · ${esc(r.order_ref)}` : ""}<br>${esc(fmtWhen(r.last_sent_at || r.remind_at, tz))}${
      r.nag_minutes ? `<br>Reminding you ${esc(nagLabel(r.nag_minutes))}` : ""
    }</p>${r.notes ? `<p>${esc(r.notes).replace(/\n/g, "<br>")}</p>` : ""}`;
    const closed = r.status === "done" || r.status === "cancelled" || (r.repeat !== "none" && !r.nag_next_at && r.status !== "sent");
    if (closed && r.repeat === "none")
      return page("Already done", `${info}<p class="ok">✓ Already marked done.</p><a class="b" href="/admin/reminders">Open reminders</a>`);
    const label = r.repeat === "none" ? "✓ Mark as done" : "✓ Done for this time";
    return page(r.title, `${info}<form method="post"><button type="submit">${label}</button></form>
<p class="m" style="margin-top:12px">${r.repeat === "none" ? "This stops the reminders." : "This stops the “still not done” messages. The next scheduled reminder still comes."}</p>`);
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const k = new URL(request.url).searchParams.get("k");
  return guard(async () => {
    const r = await markDoneByLink(id, k);
    return page("Done", `<h1>${esc(r.title)}</h1><p class="ok">✓ ${r.repeat === "none" ? "Marked done. No more reminders for this." : "Done for this time. No more “still not done” messages until it's due again."}</p><a class="b" href="/admin/reminders">Open reminders</a>`);
  });
}
