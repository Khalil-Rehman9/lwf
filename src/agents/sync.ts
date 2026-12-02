import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { and, desc, eq } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { getEleven, AGENT_TUNING, DEFAULT_LLM, type DataCollectionItem, type ToolSpec } from "@/lib/elevenlabs";
import { sha256 } from "@/lib/util";
import { env } from "@/lib/env";
import { publicUrl } from "@/lib/twilio";
import { audit } from "@/lib/audit";

const dir = path.join(process.cwd(), "src", "agents");
export function loadScript(variant: "A" | "B") {
  const raw = readFileSync(path.join(dir, `script-${variant.toLowerCase()}.md`), "utf8");
  const first = /## FIRST MESSAGE\s+([\s\S]*?)\n## SYSTEM PROMPT/.exec(raw)?.[1].trim();
  const prompt = /## SYSTEM PROMPT\s+([\s\S]*)$/.exec(raw)?.[1].trim();
  if (!first || !prompt) throw new Error(`script-${variant}.md is missing a section`);
  return { firstMessage: first, prompt };
}

const str = (description: string) => ({ type: "string", description });
export function toolSpecs(variant: "A" | "B", secret: string): ToolSpec[] {
  const t = (name: string, description: string, properties: ToolSpec["properties"] = {}, required: string[] = []): ToolSpec => ({
    name, description, url: publicUrl(`/api/agent-tools/${name}`), secretHeader: "x-agent-tool-secret", secret, properties, required,
  });
  return [
    t("capture_mobile_number", "Save the homeowner's mobile number. Default: they agreed to use the number you are calling, so send number \"called\" (nothing to read back). Only if they give a different number, send its digits and read back the last four.", { number: str("The word called when they agreed to use the number you are calling. Otherwise: Exactly the 10 digits of a US mobile number as the homeowner said them. Never call with fewer or more digits; ask again instead.") }, ["number"]),
    ...(variant === "A" ? [t("send_sms_summary", "Send the short summary text to the captured mobile number. Only after the homeowner agreed to a text. Answers textSent true only when the text really went out; otherwise do not say it was sent.")] : []),
    t("book_appointment", "Book the 10 minute call with the loan officer. Pass the slot_id of the option the homeowner chose.", { slot: str("slot_id exactly as given in the open slots") }, ["slot"]),
    t("schedule_callback", "Schedule a callback when the homeowner is busy or asks to be reached later. The server checks the calling hours and holidays; if it refuses a time, offer another as its message says.", { datetime: str("Pacific local date and time with no offset, like 2026-12-03T17:30:00; the server reads it as Pacific"), note: str("Short note") }, ["datetime"]),
    t("add_to_dnc", "Add the homeowner to the do not call list when they ask to be removed."),
    t("log_call_end", "Record why the call is ending. Call it right before end_call.", { reason: str("Short reason") }),
  ];
}

/** Post-call analysis fields (ElevenLabs platform_settings.data_collection). Keys are read back in normalizeAnalysis via data_collection_results[key].value. */
export const DATA_COLLECTION: Record<string, DataCollectionItem> = {
  outcome: { type: "string", description: "Final result of the call. Exactly one of: booked, callback, declined, voicemail, no_answer, wrong_number, removed, text_sent, failed. Use removed when the homeowner asked not to be called again." },
  use_case: { type: "string", description: "What the homeowner said they might use home equity for (for example renovation, paying off debt, college). Empty if they did not say." },
  objection: { type: "string", description: "The main objection or reason for declining, in a few words. Empty if none." },
  summary_line: { type: "string", description: "One plain sentence (under 160 characters) summarizing the call for the loan officer. No phone numbers." },
  callback_note: { type: "string", description: "When and how the homeowner asked to be called back, in their words. Empty if no callback was requested." },
  mobile_number: { type: "string", description: "The mobile number the homeowner gave for texting, digits only. Empty if none was given." },
};

/** ElevenLabs default (premade) female voices, usable in any workspace. ELEVENLABS_VOICE_ID takes one of these names or any voice_id. */
export const FEMALE_VOICES = {
  hope: "tnSpp4vdxKPjI9w0GnoV", // Voice Library "Hope - upbeat and clear", American, conversational; best with the V4 model
  sarah: "EXAVITQu4vr4xnSDxMaL", // American, mature, reassuring, confident
  bella: "hpp4J3VqNfWAUOO0d1Us", // American, professional, bright, warm
  laura: "FGY2WhTYpPnrIDTdsKH5", // American, young, enthusiastic
  jessica: "cgSgspJ2msm6clMCkdW9", // American, young, playful, warm
  matilda: "XrExE9yKIg1WjnnlVkGX", // American, professional alto
  alice: "Xb7hH8MSUJpSbSDYk0k2", // British, clear, friendly
  lily: "pFZP5JQG7iQjIQuC4Bku", // British, velvety, warm
} as const;
/** Default agent voice: Hope (test agent F won, 2026-12-01); the agent still introduces itself as Jessica. */
export const AGENT_VOICE_ID = FEMALE_VOICES.hope;
/** Name from FEMALE_VOICES (any case) or a raw voice_id; empty = Hope. */
export function resolveVoiceId(value: string | null | undefined): string {
  const v = value?.trim();
  if (!v) return AGENT_VOICE_ID;
  return FEMALE_VOICES[v.toLowerCase() as keyof typeof FEMALE_VOICES] ?? v;
}

/** Create or update both agents, hash the prompt and record a new active AgentVersion when anything changed. */
export async function syncAgents(actor = "agents:sync") {
  const secret = env("AGENT_TOOL_SECRET");
  if (!secret) throw new Error("AGENT_TOOL_SECRET required");
  const out: { variant: "A" | "B"; version: string; changed: boolean; agentId: string }[] = [];
  const webhookUrl = publicUrl("/api/webhooks/elevenlabs");
  const webhook = await getEleven().ensurePostCallWebhook(webhookUrl);
  const voiceId = resolveVoiceId(env("ELEVENLABS_VOICE_ID"));
  const llm = env("ELEVENLABS_LLM") ?? DEFAULT_LLM;
  for (const variant of ["A", "B"] as const) {
    const { firstMessage, prompt } = loadScript(variant);
    const tools = toolSpecs(variant, secret);
    // The tuning and the LLM are part of the hash, so changing either makes a new agent version and pushes the update.
    const promptHash = sha256(JSON.stringify({ firstMessage, prompt, tools: tools.map((x) => [x.name, x.description, x.properties]), dataCollection: DATA_COLLECTION, webhookId: webhook.webhookId, voiceId, llm, tuning: AGENT_TUNING }));
    const [active] = await db.select().from(schema.agentVersion).where(and(eq(schema.agentVersion.variant, variant), eq(schema.agentVersion.active, true)));
    if (active && active.promptHash === promptHash) { out.push({ variant, version: active.version, changed: false, agentId: active.elevenAgentId ?? "" }); continue; }
    const { agentId } = await getEleven().upsertAgent({ name: `Reconnect ${variant}`, variant, prompt, firstMessage, tools, webhookUrl, postCallWebhookId: webhook.webhookId, dataCollection: DATA_COLLECTION, voiceId, llm, existingAgentId: active?.elevenAgentId ?? env(`ELEVENLABS_AGENT_ID_${variant}`) ?? null });
    const [last] = await db.select({ v: schema.agentVersion.version }).from(schema.agentVersion).where(eq(schema.agentVersion.variant, variant)).orderBy(desc(schema.agentVersion.createdAt)).limit(1);
    const version = `v${(last ? Number(last.v.replace(/\D/g, "")) : 0) + 1}`;
    await db.transaction(async (tx) => {
      await tx.update(schema.agentVersion).set({ active: false }).where(and(eq(schema.agentVersion.variant, variant), eq(schema.agentVersion.active, true)));
      await tx.insert(schema.agentVersion).values({ variant, version, elevenAgentId: agentId, promptHash, active: true });
      await audit(actor, "agent_version.activate", `agent:${variant}`, { version: active?.version ?? null }, { version, promptHash: promptHash.slice(0, 12) }, tx);
    });
    out.push({ variant, version, changed: true, agentId });
  }
  return Object.assign(out, { webhook });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncAgents().then((r) => {
    console.log(r.map((x) => `${x.variant} ${x.version} ${x.changed ? "updated" : "unchanged"}`).join(", "));
    console.log(r.webhook.webhookId ? `Post-call webhook attached: ${r.webhook.webhookId}${r.webhook.created ? " (created)" : ""}` : "Post-call webhook NOT attached.");
    if (r.webhook.manualStep) console.warn(`REQUIRED MANUAL STEP: ${r.webhook.manualStep}`);
    return sql.end();
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
