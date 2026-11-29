import { type Coach, type CoachTone, type Reminder, COACH_TONES, typeInfo } from "./reminder-types";

/**
 * AI talking ideas for a reminder.
 *
 *  Google Gemini (free tier): GEMINI_API_KEY — model GEMINI_MODEL, default gemini-3.8-flash.
 *  Claude (Anthropic API, paid): ANTHROPIC_API_KEY — model ANTHROPIC_MODEL, default claude-sonnet-5-5.
 *
 * If both keys are set, Claude is used unless AI_PROVIDER=gemini.
 */

const CLAUDE_API = "https://api.anthropic.com/v1/messages";
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models";

type Provider = "claude" | "gemini";
function provider(): Provider | null {
  const want = (process.env.AI_PROVIDER || "").toLowerCase();
  const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY),
    hasGemini = Boolean(process.env.GEMINI_API_KEY);
  if (want === "gemini" && hasGemini) return "gemini";
  if (want === "claude" && hasClaude) return "claude";
  return hasClaude ? "claude" : hasGemini ? "gemini" : null;
}
const claudeModel = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
const geminiModel = () => process.env.GEMINI_MODEL || "gemini-3.8-flash";

export const coachReady = () => provider() !== null;
/** Shown on the page, e.g. "Google Gemini (gemini-3.8-flash)". */
export function coachModelLabel() {
  const p = provider();
  return p === "claude" ? `Claude (${claudeModel()})` : p === "gemini" ? `Google Gemini (${geminiModel()})` : "";
}

const ABOUT_BUSINESS = `OG Shirts (ogshirtsusa.com) is a small custom-apparel business based in Phoenix, Arizona, USA.
It makes custom team and company wear: cricket jerseys, rugby, soccer and basketball shirts, school shirts and company polos,
with customers' logos, names and numbers. Customers are mostly sports clubs, schools and small companies in the US.
Production is done by a partner team in India (fabric, sublimation printing, embroidery, stitching, QC, shipping to the US).
Usual order flow: request a quote → design / mockup → customer approves design → optional physical sample → deposit/payment
→ production in India → quality check → shipping with tracking → feedback.
The person using this is the owner. English is the business language with both customers and the India team.`;

const TOOL = {
  name: "talking_guide",
  description: "Give the owner a practical guide for this conversation or task.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["goal", "opening", "talking_points", "questions", "if_they_say", "closing", "vocabulary", "sms", "whatsapp", "tips"],
    properties: {
      goal: { type: "string", description: "What this conversation should achieve, one short sentence." },
      opening: { type: "array", items: { type: "string" }, description: "2–3 natural ways to start the call or message, full sentences." },
      talking_points: { type: "array", items: { type: "string" }, description: "4–6 full sentences to say, in a sensible order, ready to read out." },
      questions: { type: "array", items: { type: "string" }, description: "3–4 useful questions to ask." },
      if_they_say: {
        type: "array",
        description: "2–3 likely replies or objections and a good answer to each.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["they_say", "you_say"],
          properties: { they_say: { type: "string" }, you_say: { type: "string" } },
        },
      },
      closing: { type: "array", items: { type: "string" }, description: "1–2 closing sentences that agree a clear next step and date." },
      vocabulary: {
        type: "array",
        description: "6–8 useful business words or phrases for this conversation (apparel / customer service / production).",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["phrase", "meaning", "example"],
          properties: {
            phrase: { type: "string" },
            meaning: { type: "string", description: "Simple meaning, under 12 words." },
            example: { type: "string", description: "One example sentence using it in this situation." },
          },
        },
      },
      sms: { type: "array", items: { type: "string" }, description: "2 ready-to-send text messages, each under 300 characters." },
      whatsapp: { type: "string", description: "1 ready-to-send WhatsApp message, a little warmer, under 600 characters, may use 1–2 emoji." },
      tips: { type: "array", items: { type: "string" }, description: "2–3 short tips on tone and delivery." },
    },
  },
} as const;

function prompt(r: Pick<Reminder, "type" | "title" | "notes" | "order_ref">, tone: CoachTone) {
  const t = typeInfo(r.type);
  const toneLabel = COACH_TONES.find((x) => x.key === tone)?.label || "Friendly";
  const who =
    r.type === "talk_india" || r.type === "production"
      ? "The other side is the production partner team in India (colleagues, not customers)."
      : r.type === "custom" || r.type === "meeting"
        ? "Work out from the text who the other person is likely to be."
        : "The other side is a customer (club, school or company contact).";
  return `${ABOUT_BUSINESS}

The owner has this reminder and wants help with what to say:
- Type: ${t.label}
- Reminder: ${r.title}
${r.order_ref ? `- Order / customer: ${r.order_ref}\n` : ""}${r.notes ? `- Notes: ${r.notes}\n` : ""}
${who}
Tone: ${toneLabel}.

Write a practical talking guide using the talking_guide tool.
- Use clear, natural, polite business English that sounds like a real person, not a script robot. Short sentences.
- Make it specific to this reminder (use the order number / customer name / notes where they help). Don't invent facts
  such as prices, dates or quantities: where one is needed, write a placeholder in square brackets, e.g. [date].
- Vocabulary should be words a non-native speaker will find useful and impressive but natural in this conversation.
- SMS and WhatsApp drafts must be ready to send as they are (placeholders in [brackets] only where unavoidable).`;
}

function clean(c: Coach): Coach {
  const arr = (v: unknown, n: number) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && x.trim()).slice(0, n).map((x: string) => x.trim());
  const objs = <T,>(v: unknown, keys: (keyof T)[], n: number) =>
    (Array.isArray(v) ? v : [])
      .filter((o) => o && typeof o === "object" && keys.every((k) => typeof (o as Record<string, unknown>)[k as string] === "string"))
      .slice(0, n) as T[];
  return {
    goal: String(c.goal || "").trim(),
    opening: arr(c.opening, 4),
    talking_points: arr(c.talking_points, 8),
    questions: arr(c.questions, 6),
    if_they_say: objs<Coach["if_they_say"][number]>(c.if_they_say, ["they_say", "you_say"], 4),
    closing: arr(c.closing, 3),
    vocabulary: objs<Coach["vocabulary"][number]>(c.vocabulary, ["phrase", "meaning", "example"], 10),
    sms: arr(c.sms, 3),
    whatsapp: String(c.whatsapp || "").trim(),
    tips: arr(c.tips, 4),
  };
}

export async function generateCoach(r: Pick<Reminder, "type" | "title" | "notes" | "order_ref">, tone: CoachTone, timeoutMs = 45000): Promise<Coach> {
  const p = provider();
  if (!p) throw new Error("Talking ideas aren't switched on yet — add GEMINI_API_KEY (free) or ANTHROPIC_API_KEY in Vercel.");
  const c = clean(p === "gemini" ? await geminiGuide(prompt(r, tone), timeoutMs) : await claudeGuide(prompt(r, tone), timeoutMs));
  if (!c.talking_points.length && !c.opening.length) throw new Error("The AI didn't return ideas — please try again.");
  return c;
}

async function claudeGuide(text: string, timeoutMs: number): Promise<Coach> {
  const key = process.env.ANTHROPIC_API_KEY!;
  const res = await fetch(CLAUDE_API, {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: claudeModel(),
      max_tokens: 3000,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [{ role: "user", content: text }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const j = (await res.json().catch(() => ({}))) as {
    content?: { type: string; name?: string; input?: unknown }[];
    error?: { type?: string; message?: string };
  };
  if (!res.ok) {
    const msg = j.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new Error("The Anthropic API key isn't valid.");
    if (res.status === 429 || res.status === 529) throw new Error("Claude is busy right now — try again in a minute.");
    throw new Error(`Claude: ${msg}`.slice(0, 300));
  }
  const block = j.content?.find((b) => b.type === "tool_use" && b.name === TOOL.name);
  if (!block?.input) throw new Error("Claude didn't return ideas — please try again.");
  return block.input as Coach;
}

// ---------------------------------------------------------------- Google Gemini
type GeminiReply = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
};

/** Gemini returns JSON as text; it may come wrapped in ``` fences. */
function parseJsonText(t: string): Coach {
  const s = t.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(s) as Coach;
  } catch {
    const a = s.indexOf("{"),
      b = s.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1)) as Coach;
    throw new Error("The AI's answer wasn't readable — please try again.");
  }
}

async function geminiCall(model: string, body: object, timeoutMs: number) {
  const res = await fetch(`${GEMINI_API}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": process.env.GEMINI_API_KEY!, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  return { res, j: (await res.json().catch(() => ({}))) as GeminiReply };
}

async function geminiGuide(text: string, timeoutMs: number): Promise<Coach> {
  const contents = [{ role: "user", parts: [{ text: `${text}\n\nReply with JSON only, matching the schema.` }] }];
  const schema = TOOL.input_schema;
  // Google has used two spellings for "answer in this JSON schema"; try the long-standing one first.
  const bodies = [
    { contents, generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 4096 } },
    { contents, generationConfig: { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } }, maxOutputTokens: 4096 } },
  ];
  let model = geminiModel();
  let last: { res: Response; j: GeminiReply } | null = null;
  for (let i = 0; i < bodies.length; i++) {
    last = await geminiCall(model, bodies[i], timeoutMs);
    // Model name retired → use Google's "latest Flash" alias.
    if (last.res.status === 404 && model !== "gemini-flash-latest") {
      model = "gemini-flash-latest";
      last = await geminiCall(model, bodies[i], timeoutMs);
    }
    const msg = last.j.error?.message || "";
    if (last.res.status === 400 && /unknown name|invalid json payload|cannot find field/i.test(msg) && i < bodies.length - 1) continue;
    break;
  }
  const { res, j } = last!;
  if (!res.ok) {
    const msg = j.error?.message || `HTTP ${res.status}`;
    if (/api key not valid|api_key_invalid/i.test(msg) || res.status === 401 || res.status === 403)
      throw new Error("The Gemini API key isn't valid (check GEMINI_API_KEY in Vercel).");
    if (res.status === 429) throw new Error("Gemini's free limit is used up for now — try again later.");
    if (res.status >= 500) throw new Error("Gemini is busy right now — try again in a minute.");
    throw new Error(`Gemini: ${msg}`.slice(0, 300));
  }
  if (j.promptFeedback?.blockReason) throw new Error(`Gemini declined this request (${j.promptFeedback.blockReason}).`);
  const out = (j.candidates?.[0]?.content?.parts || [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
  if (!out.trim()) throw new Error("Gemini didn't return ideas — please try again.");
  return parseJsonText(out);
}

/** Plain-text version for emails. */
export function coachText(c: Coach) {
  const sec = (h: string, items: string[]) => (items.length ? [``, h, ...items.map((x) => `• ${x}`)] : []);
  return [
    `🎯 Goal: ${c.goal}`,
    ...sec("How to start", c.opening),
    ...sec("What to say", c.talking_points),
    ...sec("Questions to ask", c.questions),
    ...sec("If they say…", c.if_they_say.map((x) => `“${x.they_say}” → ${x.you_say}`)),
    ...sec("Close with", c.closing),
    ...sec("Useful words", c.vocabulary.map((v) => `${v.phrase} — ${v.meaning}. e.g. “${v.example}”`)),
    ...sec("Text message ideas", c.sms),
    ...(c.whatsapp ? ["", "WhatsApp idea", c.whatsapp] : []),
    ...sec("Tips", c.tips),
  ].join("\n");
}
