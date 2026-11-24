import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { and, desc, eq } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { getEleven, type ToolSpec } from "@/lib/elevenlabs";
import { sha256 } from "@/lib/util";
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
    t("capture_mobile_number", "Save the homeowner's mobile number. Returns the last four digits to read back.", { number: str("10 digit US mobile number as spoken") }, ["number"]),
    ...(variant === "A" ? [t("send_sms_summary", "Send the short summary text to the captured mobile number. Only after the homeowner agreed to a text.")] : []),
    t("book_appointment", "Book the 10 minute call with the loan officer. Pass the slot_id of the option the homeowner chose.", { slot: str("slot_id exactly as given in the open slots") }, ["slot"]),
    t("schedule_callback", "Schedule a callback when the homeowner is busy.", { datetime: str("Local Pacific date and time, ISO 8601 like 2026-12-03T17:30:00"), note: str("Short note") }, ["datetime"]),
    t("add_to_dnc", "Add the homeowner to the do not call list when they ask to be removed."),
    t("end_call", "Record that you are ending the call.", { reason: str("Short reason") }),
  ];
}

/** Create or update both agents, hash the prompt and record a new active AgentVersion when anything changed. */
export async function syncAgents(actor = "agents:sync") {
  const secret = process.env.AGENT_TOOL_SECRET;
  if (!secret) throw new Error("AGENT_TOOL_SECRET required");
  const out: { variant: "A" | "B"; version: string; changed: boolean; agentId: string }[] = [];
  for (const variant of ["A", "B"] as const) {
    const { firstMessage, prompt } = loadScript(variant);
    const tools = toolSpecs(variant, secret);
    const promptHash = sha256(JSON.stringify({ firstMessage, prompt, tools: tools.map((x) => [x.name, x.description, x.properties]) }));
    const [active] = await db.select().from(schema.agentVersion).where(and(eq(schema.agentVersion.variant, variant), eq(schema.agentVersion.active, true)));
    if (active && active.promptHash === promptHash) { out.push({ variant, version: active.version, changed: false, agentId: active.elevenAgentId ?? "" }); continue; }
    const { agentId } = await getEleven().upsertAgent({ name: `Alex ${variant}`, variant, prompt, firstMessage, tools, webhookUrl: publicUrl("/api/webhooks/elevenlabs"), existingAgentId: active?.elevenAgentId ?? process.env[`ELEVENLABS_AGENT_ID_${variant}`] ?? null });
    const [last] = await db.select({ v: schema.agentVersion.version }).from(schema.agentVersion).where(eq(schema.agentVersion.variant, variant)).orderBy(desc(schema.agentVersion.createdAt)).limit(1);
    const version = `v${(last ? Number(last.v.replace(/\D/g, "")) : 0) + 1}`;
    await db.transaction(async (tx) => {
      await tx.update(schema.agentVersion).set({ active: false }).where(and(eq(schema.agentVersion.variant, variant), eq(schema.agentVersion.active, true)));
      await tx.insert(schema.agentVersion).values({ variant, version, elevenAgentId: agentId, promptHash, active: true });
      await audit(actor, "agent_version.activate", `agent:${variant}`, { version: active?.version ?? null }, { version, promptHash: promptHash.slice(0, 12) }, tx);
    });
    out.push({ variant, version, changed: true, agentId });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncAgents().then((r) => { console.log(r.map((x) => `${x.variant} ${x.version} ${x.changed ? "updated" : "unchanged"}`).join(", ")); return sql.end(); }).catch((e) => { console.error(e.message); process.exit(1); });
}
