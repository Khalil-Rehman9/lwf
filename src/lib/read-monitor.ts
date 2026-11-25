/** Health, QA, audit log and account read models added in redesign phase 8. Same permissions as the existing healthView / qaDashboard / auditLogView. */
import { and, desc, eq, gte, inArray, like, or, sql as dsql, type SQL } from "drizzle-orm";
import Papa from "papaparse";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { maskDeep, maskPhonesInText } from "./util";
import { fmtPT, ptParts, ptToUtc } from "./time";
import { CRON_NAMES } from "./queries";

/** Interval per cron job, from vercel.json. */
export const CRON_INTERVAL_MIN: Record<(typeof CRON_NAMES)[number], number> = { dispatch: 1, reconcile: 2, backfill: 10, reminders: 60 };
export const HEARTBEAT_BUCKETS = 48; // half hours in 24 h

/** Turns sparse { bucket, n } rows (bucket 0 = newest) into a dense array, oldest first. Buckets outside 0..size-1 are dropped. */
export function fillBuckets(rows: { bucket: number; n: number }[], size: number): number[] {
  const out = new Array<number>(size).fill(0);
  for (const r of rows) if (r.bucket >= 0 && r.bucket < size) out[size - 1 - r.bucket] += r.n;
  return out;
}
/** Seconds until the next run of a job that started at `last` and runs every `everyMin`. Null when it never ran. */
export function nextRunIn(last: Date | null, everyMin: number, now: Date): number | null {
  if (!last) return null;
  const every = everyMin * 60; const since = Math.max(0, (now.getTime() - last.getTime()) / 1000);
  return Math.max(0, Math.round(every - (since % every)));
}

const ageBucket = (col: SQL | typeof schema.webhookEvent.receivedAt, now: Date, sec: number) => dsql<number>`floor(extract(epoch from (${now.toISOString()}::timestamptz - ${col})) / ${sec})::int`;

/** Heartbeat per provider (48 half-hour buckets), last 10 runs per cron job, errors per hour over 24 h. Admin and operator. */
export async function healthExtras(s: Session, now = new Date()) {
  guard(s, "health_view");
  const since = new Date(now.getTime() - 24 * 3600_000);
  const hb = ageBucket(schema.webhookEvent.receivedAt, now, 1800);
  const [hooks, callErr, smsErr, cronErr, ...runs] = await Promise.all([
    db.select({ provider: schema.webhookEvent.provider, bucket: hb, n: dsql<number>`count(*)::int` }).from(schema.webhookEvent).where(gte(schema.webhookEvent.receivedAt, since)).groupBy(dsql`1`, dsql`2`),
    db.select({ bucket: ageBucket(dsql`${schema.call.createdAt}`, now, 3600), failed: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'failed')::int`, timedOut: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'timed_out')::int` })
      .from(schema.call).where(and(eq(schema.call.isSeeded, false), gte(schema.call.createdAt, since), inArray(schema.call.outcome, ["failed", "timed_out"]))).groupBy(dsql`1`),
    db.select({ bucket: ageBucket(dsql`${schema.sms.createdAt}`, now, 3600), n: dsql<number>`count(*)::int` }).from(schema.sms).where(and(inArray(schema.sms.status, ["failed", "undelivered"]), gte(schema.sms.createdAt, since))).groupBy(dsql`1`),
    db.select({ bucket: ageBucket(dsql`${schema.cronRun.startedAt}`, now, 3600), n: dsql<number>`count(*)::int` }).from(schema.cronRun).where(and(eq(schema.cronRun.ok, false), gte(schema.cronRun.startedAt, since))).groupBy(dsql`1`),
    ...CRON_NAMES.map((n) => db.select({ ok: schema.cronRun.ok, at: schema.cronRun.startedAt }).from(schema.cronRun).where(eq(schema.cronRun.name, n)).orderBy(desc(schema.cronRun.startedAt)).limit(10)),
  ]);
  const heartbeat = Object.fromEntries(["elevenlabs", "twilio-voice", "twilio-sms", "twilio-sms-status"].map((p) => [p, fillBuckets(hooks.filter((h) => h.provider === p), HEARTBEAT_BUCKETS)]));
  const cron = CRON_NAMES.map((name, i) => {
    const r = runs[i] as { ok: boolean | null; at: Date }[];
    return { name, everyMin: CRON_INTERVAL_MIN[name], last10: r.map((x) => x.ok).reverse(), nextInSec: nextRunIn(r[0]?.at ?? null, CRON_INTERVAL_MIN[name], now) };
  });
  const hours = {
    failed: fillBuckets(callErr.map((r) => ({ bucket: r.bucket, n: r.failed })), 24), timedOut: fillBuckets(callErr.map((r) => ({ bucket: r.bucket, n: r.timedOut })), 24),
    sms: fillBuckets(smsErr, 24), cron: fillBuckets(cronErr, 24),
  };
  return { heartbeat, cron, hours };
}

// ---------- audit log ----------
export const AUDIT_CATEGORIES = { settings: { label: "Settings", prefix: "setting." }, leads: { label: "Leads", prefix: "lead" }, campaigns: { label: "Campaigns", prefix: "campaign." }, dnc: { label: "Do not call", prefix: "dnc." }, users: { label: "Users", prefix: "user." }, agent: { label: "Agent", prefix: "agent" } } as const;
export type AuditCategory = keyof typeof AUDIT_CATEGORIES;
export const isAuditCategory = (v: unknown): v is AuditCategory => typeof v === "string" && v in AUDIT_CATEGORIES;
const SYSTEM_ACTORS = ["agent", "system", "test", "cron"];
export const isSystemActor = (a: string) => SYSTEM_ACTORS.includes(a) || a.includes(":") || a.includes("-script");

const FLAG_LABEL: Record<string, string> = { suppressed: "Suppressed", consent: "Consent", approved: "Approved" };
const onOff = (v: unknown) => (v === true ? "on" : v === false ? "off" : String(v));
/** Plain-words note for rows that carry a before and after: lead flags show each changed flag, a revealed number says only that it was revealed (the number itself is never stored). */
function auditNote(action: string, before: unknown, after: unknown): string | null {
  if (action === "lead.show_number" || action === "booking.show_number") return "Full number revealed";
  if (action !== "lead.flags") return null;
  const b = (before ?? {}) as Record<string, unknown>; const a = (after ?? {}) as Record<string, unknown>;
  const changed = Object.keys(FLAG_LABEL).filter((k) => k in a && b[k] !== a[k]).map((k) => `${FLAG_LABEL[k]} ${onOff(b[k])} → ${onOff(a[k])}`);
  return changed.length ? changed.join(", ") : null;
}

/** Latest audit rows, optionally one category. Admin only; values masked. A DNC removal shows its reason. */
export async function auditView(s: Session, f: { category?: string; limit?: number } = {}) {
  guard(s, "audit_view");
  const c = isAuditCategory(f.category) ? AUDIT_CATEGORIES[f.category] : null;
  const rows = await db.select().from(schema.auditLog).where(c ? like(schema.auditLog.action, `${c.prefix}%`) : undefined).orderBy(desc(schema.auditLog.at)).limit(Math.min(f.limit ?? 50, 1000));
  return rows.map((r) => {
    const after = maskDeep(r.after) as Record<string, unknown> | null;
    const note = r.action === "dnc.remove" && typeof after?.removalReason === "string" ? `Reason: ${after.removalReason}` : auditNote(r.action, r.before, r.after);
    return { id: r.id, at: r.at.toISOString(), actor: r.actor, system: isSystemActor(r.actor), action: r.action, entity: maskPhonesInText(r.entity), note };
  });
}
export async function auditCsv(s: Session, f: { category?: string } = {}) {
  const rows = await auditView(s, { ...f, limit: 1000 });
  const safe = (v: unknown) => { const t = v == null ? "" : String(v); return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; };
  return Papa.unparse({ fields: ["when_pt", "actor", "action", "entity", "note"], data: rows.map((r) => [fmtPT(r.at, "yyyy-MM-dd HH:mm:ss"), r.actor, r.action, r.entity, r.note ?? ""].map(safe)) });
}

// ---------- QA extras ----------
const QA_FAIL = dsql`exists (select 1 from jsonb_each(${schema.call.qaChecks}) e where (e.value->>'pass')::boolean = false)`;
/** All-4-pass rate per PT day for the last `days` days (oldest first) and the homeowner name per failing call. Admin and operator. */
export async function qaExtras(s: Session, callIds: string[], now = new Date(), days = 7) {
  guard(s, "qa_view");
  const start = ptToUtc(ptParts(new Date(now.getTime() - (days - 1) * 86400_000)).date, "00:00");
  const day = dsql<string>`to_char(${schema.call.createdAt} at time zone 'America/Los_Angeles', 'YYYY-MM-DD')`;
  const [rows, names] = await Promise.all([
    db.select({ day, graded: dsql<number>`count(*)::int`, failed: dsql<number>`count(*) filter (where ${QA_FAIL})::int` }).from(schema.call)
      .where(and(eq(schema.call.isSeeded, false), dsql`${schema.call.qaChecks} is not null`, gte(schema.call.createdAt, start))).groupBy(dsql`1`),
    callIds.length ? db.select({ id: schema.call.id, name: schema.lead.ownerNames }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId)).where(inArray(schema.call.id, callIds)) : Promise.resolve([]),
  ]);
  const trend = Array.from({ length: days }, (_, i) => {
    const d = ptParts(new Date(start.getTime() + (i * 24 + 12) * 3600_000)).date; const r = rows.find((x) => x.day === d);
    return { day: d, graded: r?.graded ?? 0, rate: r?.graded ? Math.round(((r.graded - r.failed) / r.graded) * 100) : null };
  });
  return { trend, names: Object.fromEntries(names.map((n) => [n.id, n.name])) as Record<string, string> };
}

// ---------- account ----------
/** The signed-in user's own last password change (from the audit log). Any role, own row only. */
export async function accountView(s: Session) {
  guard(s, "view");
  const [r] = await db.select({ at: schema.auditLog.at }).from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, "user.password_change"), or(eq(schema.auditLog.entity, `user:${s.username}`)))).orderBy(desc(schema.auditLog.at)).limit(1);
  return { passwordChangedAt: r?.at.toISOString() ?? null };
}
