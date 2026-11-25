/** Do not call read model (redesign phase 8). Numbers leave this module masked only. */
import { and, desc, eq, sql as dsql, type SQL } from "drizzle-orm";
import Papa from "papaparse";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { maskPhone } from "./mask";
import { fmtPT } from "./time";

export const DNC_REASONS = ["agent_request", "sms_stop", "manual", "import"] as const;
export type DncReasonKey = (typeof DNC_REASONS)[number];
export const DNC_REASON_LABEL: Record<DncReasonKey, string> = { agent_request: "Asked on call", sms_stop: "Texted STOP", manual: "Added by hand", import: "List import" };
export const isDncReason = (v: unknown): v is DncReasonKey => typeof v === "string" && (DNC_REASONS as readonly string[]).includes(v);

/** Who added the entry, for people: the voice agent is "Reconnect", scripts and webhooks are "System". */
export function dncAddedBy(createdBy: string | null): { name: string; system: boolean } {
  if (!createdBy) return { name: "System", system: true };
  if (createdBy === "agent") return { name: "Reconnect", system: true };
  if (createdBy === "system" || createdBy.includes(":") || createdBy.startsWith("webhook")) return { name: createdBy === "system" ? "System" : createdBy, system: true };
  return { name: createdBy, system: false };
}

export type DncFilters = { q?: string; reason?: string };
function where(f: DncFilters): SQL | undefined {
  const t = f.q?.trim().slice(0, 80);
  const like = t ? `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null; const digits = t?.replace(/\D/g, "") ?? "";
  return and(
    isDncReason(f.reason) ? eq(schema.dnc.reason, f.reason) : undefined,
    like ? dsql`(${schema.lead.ownerNames} ilike ${like}${digits.length >= 4 ? dsql` or ${schema.dnc.phoneE164} like ${`%${digits}%`}` : dsql``})` : undefined,
  );
}

/** Table rows (newest first, max 500) plus counts per reason for the filter. Any signed-in role. */
export async function dncView(s: Session, f: DncFilters = {}) {
  guard(s, "view");
  const [rows, counts] = await Promise.all([
    db.select({ d: schema.dnc, name: schema.lead.ownerNames }).from(schema.dnc).leftJoin(schema.lead, eq(schema.lead.id, schema.dnc.leadId)).where(where(f)).orderBy(desc(schema.dnc.createdAt)).limit(500),
    db.select({ reason: schema.dnc.reason, n: dsql<number>`count(*)::int` }).from(schema.dnc).groupBy(schema.dnc.reason),
  ]);
  const byReason = Object.fromEntries(DNC_REASONS.map((r) => [r, counts.find((c) => c.reason === r)?.n ?? 0])) as Record<DncReasonKey, number>;
  return {
    rows: rows.map(({ d, name }) => ({
      id: d.id, phone: maskPhone(d.phoneE164), homeowner: name, leadId: d.leadId, reason: d.reason, reasonLabel: DNC_REASON_LABEL[d.reason],
      addedBy: dncAddedBy(d.createdBy), at: d.createdAt.toISOString(), callHref: d.callId ? `/calls/${d.callId}` : null,
    })),
    byReason, total: Object.values(byReason).reduce((a, b) => a + b, 0),
  };
}

const csvSafe = (v: unknown) => { const t = v == null ? "" : String(v); return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; };
/** CSV export with masked numbers, same filters as the table. */
export async function dncCsv(s: Session, f: DncFilters = {}): Promise<string> {
  const v = await dncView(s, f);
  return Papa.unparse({
    fields: ["number_masked", "homeowner", "reason", "added_by", "added_pt", "call_id"],
    data: v.rows.map((r) => [r.phone, r.homeowner ?? "", r.reasonLabel, r.addedBy.name, fmtPT(r.at, "yyyy-MM-dd HH:mm"), r.callHref?.split("/").pop() ?? ""].map(csvSafe)),
  });
}
