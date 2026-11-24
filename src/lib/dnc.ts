import { and, eq, inArray, or, sql as dsql } from "drizzle-orm";
import { db, schema, type Exec } from "@/db";
import { audit } from "./audit";
import { maskPhone } from "./mask";

export type DncReason = "agent_request" | "sms_stop" | "manual" | "import";

export async function isDnc(numbers: string[], exec: Exec = db): Promise<boolean> {
  const nums = numbers.filter(Boolean);
  if (nums.length === 0) return false;
  const r = await exec.select({ id: schema.dnc.id }).from(schema.dnc).where(inArray(schema.dnc.phoneE164, nums)).limit(1);
  return r.length > 0;
}
export async function dncSet(numbers: string[], exec: Exec = db): Promise<Set<string>> {
  if (numbers.length === 0) return new Set();
  const out = new Set<string>();
  for (let i = 0; i < numbers.length; i += 1000) {
    const r = await exec.select({ p: schema.dnc.phoneE164 }).from(schema.dnc).where(inArray(schema.dnc.phoneE164, numbers.slice(i, i + 1000)));
    for (const x of r) out.add(x.p);
  }
  return out;
}

/**
 * Add a number to DNC in one transaction: insert Dnc (idempotent on phoneE164), suppress matching leads, optionally mark the call outcome removed.
 * `skipNumberRow` is used when the number is a team test number (never block our own test phones), the lead is still suppressed.
 */
export async function addDncTx(
  tx: Exec, input: { phoneE164: string; reason: DncReason; leadId?: string | null; callId?: string | null; actor: string; skipNumberRow?: boolean; setLeadRemoved?: boolean },
) {
  let created = false;
  if (!input.skipNumberRow) {
    const r = await tx.insert(schema.dnc).values({ phoneE164: input.phoneE164, leadId: input.leadId ?? null, reason: input.reason, callId: input.callId ?? null, createdBy: input.actor }).onConflictDoNothing({ target: schema.dnc.phoneE164 }).returning({ id: schema.dnc.id });
    created = r.length > 0;
  }
  const where = input.leadId ? or(eq(schema.lead.id, input.leadId), eq(schema.lead.phoneE164, input.phoneE164)) : eq(schema.lead.phoneE164, input.phoneE164);
  await tx.update(schema.lead).set({ suppressed: true, nextCallAt: null, ...(input.setLeadRemoved ? { status: "removed" as const } : {}) }).where(where);
  await tx.update(schema.campaignLead).set({ state: "skipped", skipReason: "dnc" }).where(and(eq(schema.campaignLead.state, "pending"), inArray(schema.campaignLead.leadId, tx.select({ id: schema.lead.id }).from(schema.lead).where(where))));
  if (created) await audit(input.actor, "dnc.add", `dnc:${maskPhone(input.phoneE164)}`, null, { reason: input.reason, leadId: input.leadId ?? null, callId: input.callId ?? null }, tx);
  return { created };
}
export async function addDnc(input: Parameters<typeof addDncTx>[1]) { return db.transaction((tx) => addDncTx(tx, input)); }
void dsql;
