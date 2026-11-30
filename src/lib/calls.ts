/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import { and, eq, inArray, isNull, isNotNull, or, sql as dsql, gt, lt } from "drizzle-orm";
import { db, schema, type Exec } from "@/db";
import type { Settings } from "./settings";
import { getSettings } from "./settings";
import { isQuotaText, type ConversationData } from "./elevenlabs";
import { noteCreditsRefused } from "./credits";
import { runQa } from "./qa";
import { log } from "./util";
import { addDncTx } from "./dnc";
import { ptParts, ptToUtc } from "./time";

export type Call = typeof schema.call.$inferSelect;
export type CallStatus = Call["status"];
export type Outcome = NonNullable<Call["outcome"]>;
export type OutcomeSource = NonNullable<Call["outcomeSource"]>;

export const STATUS_RANK: Record<CallStatus, number> = { queued: 0, dialing: 1, ringing: 2, in_progress: 3, ended: 4 };
export const ACTIVE_STATUSES: CallStatus[] = ["queued", "dialing", "ringing", "in_progress"];
/** Lower number wins: booked > removed > callback > text_sent > declined > voicemail > no_answer/busy/wrong_number > failed/timed_out. */
export const OUTCOME_RANK: Record<Outcome, number> = {
  booked: 0, removed: 1, callback: 2, text_sent: 3, declined: 4, voicemail: 5, no_answer: 6, busy: 6, wrong_number: 6, failed: 7, timed_out: 7,
};
export const OUTCOMES = Object.keys(OUTCOME_RANK) as Outcome[];

/** Move status forward only. Returns true when a row changed. */
export async function advanceStatus(callId: string, next: CallStatus, patch: Partial<Call> = {}, exec: Exec = db, now = new Date()): Promise<boolean> {
  const prev = (Object.keys(STATUS_RANK) as CallStatus[]).filter((s) => STATUS_RANK[s] < STATUS_RANK[next]);
  const r = await exec.update(schema.call).set({ ...patch, status: next, updatedAt: now }).where(and(eq(schema.call.id, callId), inArray(schema.call.status, prev))).returning({ id: schema.call.id });
  return r.length > 0;
}

/** Apply an outcome only if it has equal or higher precedence than the current one. Row-locked. Returns the final outcome. */
export async function setOutcome(callId: string, outcome: Outcome, source: OutcomeSource, now = new Date()): Promise<Outcome | null> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select({ outcome: schema.call.outcome }).from(schema.call).where(eq(schema.call.id, callId)).for("update");
    if (!c) return null;
    if (c.outcome && OUTCOME_RANK[c.outcome] <= OUTCOME_RANK[outcome] && c.outcome !== outcome) return c.outcome;
    if (c.outcome === outcome) return c.outcome;
    await tx.update(schema.call).set({ outcome, outcomeSource: source, updatedAt: now }).where(eq(schema.call.id, callId));
    return outcome;
  });
}

/** A call that no provider has an id for, or one the operator already asked to hang up, has nothing left to wait for: the reconciler asks the providers once after this long. */
export const EARLY_STALE_MS = 60_000;
export function isStale(c: Pick<Call, "status" | "createdAt" | "answeredAt" | "startedAt"> & Partial<Pick<Call, "twilioCallSid" | "elevenConversationId" | "endedBy" | "updatedAt">>, s: Pick<Settings, "staleQueuedMin" | "staleInProgressMin">, now: Date): boolean {
  if (c.status === "ended") return false;
  if (c.endedBy === "operator" && c.updatedAt && now.getTime() - c.updatedAt.getTime() > EARLY_STALE_MS) return true;
  if (c.status !== "in_progress" && c.twilioCallSid === null && c.elevenConversationId === null && now.getTime() - c.createdAt.getTime() > EARLY_STALE_MS) return true;
  if (c.status === "in_progress") return now.getTime() - (c.answeredAt ?? c.startedAt ?? c.createdAt).getTime() > s.staleInProgressMin * 60_000;
  return now.getTime() - c.createdAt.getTime() > s.staleQueuedMin * 60_000;
}

/** SQL twin of the early rules in isStale. */
const earlyStaleSql = (now: Date) => { const cut = new Date(now.getTime() - EARLY_STALE_MS).toISOString(); return and(
  inArray(schema.call.status, ["queued", "dialing", "ringing", "in_progress"]),
  or(and(eq(schema.call.endedBy, "operator"), lt(schema.call.updatedAt, dsql`${cut}::timestamptz`)),
    and(inArray(schema.call.status, ["queued", "dialing", "ringing"]), isNull(schema.call.twilioCallSid), isNull(schema.call.elevenConversationId), lt(schema.call.createdAt, dsql`${cut}::timestamptz`))))!; };

/** Calls occupying a line right now: not ended, not stale, not seeded. */
function activeLineSql(now: Date, s: Pick<Settings, "staleQueuedMin" | "staleInProgressMin">) {
  const qCut = new Date(now.getTime() - s.staleQueuedMin * 60_000); const pCut = new Date(now.getTime() - s.staleInProgressMin * 60_000);
  return and(
    eq(schema.call.isSeeded, false), dsql`not coalesce(${earlyStaleSql(now)}, false)`,
    or(
      and(inArray(schema.call.status, ["queued", "dialing", "ringing"]), gt(schema.call.createdAt, qCut)),
      and(eq(schema.call.status, "in_progress"), gt(dsql`coalesce(${schema.call.answeredAt}, ${schema.call.startedAt}, ${schema.call.createdAt})`, dsql`${pCut.toISOString()}::timestamptz`)),
    ));
}
export async function activeLines(now: Date, s: Pick<Settings, "staleQueuedMin" | "staleInProgressMin">, exec: Exec = db): Promise<number> {
  const [r] = await exec.select({ n: dsql<number>`count(*)::int` }).from(schema.call).where(activeLineSql(now, s));
  return r.n;
}
/** Per campaign: lines held right now (same rule as activeLines) and dials started in the last 60 s. Campaigns with neither are left out. */
export async function campaignLoad(now: Date, s: Pick<Settings, "staleQueuedMin" | "staleInProgressMin">, exec: Exec = db): Promise<Map<string, { lines: number; lastMinute: number }>> {
  const since = new Date(now.getTime() - 60_000).toISOString();
  const rows = await exec.select({
    id: schema.call.campaignId,
    lines: dsql<number>`(count(*) filter (where ${activeLineSql(now, s)}))::int`,
    lastMinute: dsql<number>`(count(*) filter (where ${schema.call.createdAt} > ${since}::timestamptz))::int`,
  }).from(schema.call).where(and(isNotNull(schema.call.campaignId), eq(schema.call.isSeeded, false), gt(schema.call.createdAt, new Date(now.getTime() - 24 * 3600_000)))).groupBy(schema.call.campaignId);
  return new Map(rows.filter((r) => r.id && (r.lines > 0 || r.lastMinute > 0)).map((r) => [r.id!, { lines: r.lines, lastMinute: r.lastMinute }]));
}
export async function minutesUsedThisMonth(now: Date, exec: Exec = db): Promise<number> {
  const { date } = ptParts(now); const monthStart = ptToUtc(`${date.slice(0, 8)}01`, "00:00");
  const [r] = await exec.select({ s: dsql<number>`coalesce(sum(${schema.call.durationSec}),0)::int` }).from(schema.call).where(and(eq(schema.call.isSeeded, false), dsql`${schema.call.createdAt} >= ${monthStart.toISOString()}::timestamptz`));
  return Math.ceil(r.s / 60);
}

// ---------- Twilio status ----------
export type TwilioStatusInput = { callSid: string; callStatus: string; answeredBy?: string | null; durationSec?: number | null };
export async function applyTwilioStatus(i: TwilioStatusInput, now = new Date()): Promise<{ matched: boolean; changed: boolean }> {
  const [c] = await db.select().from(schema.call).where(eq(schema.call.twilioCallSid, i.callSid)).limit(1);
  if (!c) return { matched: false, changed: false };
  const st = i.callStatus.toLowerCase();
  let changed = false;
  if (st === "queued" || st === "initiated") changed = await advanceStatus(c.id, "dialing", {}, db, now);
  else if (st === "ringing") changed = await advanceStatus(c.id, "ringing", {}, db, now);
  else if (st === "in-progress" || st === "answered") changed = await advanceStatus(c.id, "in_progress", { answeredAt: c.answeredAt ?? now, startedAt: c.startedAt ?? now }, db, now);
  else if (["completed", "busy", "no-answer", "failed", "canceled"].includes(st)) {
    changed = await advanceStatus(c.id, "ended", { endedAt: now, durationSec: i.durationSec ?? c.durationSec, endedBy: c.endedBy ?? (st === "completed" ? null : "network") }, db, now);
    if (st === "busy") await setOutcome(c.id, "busy", "twilio", now);
    else if (st === "no-answer") await setOutcome(c.id, "no_answer", "twilio", now);
    else if (st === "failed" || st === "canceled") await setOutcome(c.id, "failed", "twilio", now);
    else if (i.answeredBy?.startsWith("machine")) await setOutcome(c.id, "voicemail", "twilio", now);
    await finalizeCall(c.id, now);
  }
  return { matched: true, changed };
}

// ---------- finalize ----------
const TERMINAL: Outcome[] = ["booked", "removed", "declined", "wrong_number", "text_sent"];
/** Idempotent: derive lead + campaign-lead state from an ended call's outcome. */
export async function finalizeCall(callId: string, now = new Date()) {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.call).where(eq(schema.call.id, callId));
    if (!c || c.status !== "ended" || !c.outcome) return;
    const [l] = await tx.select().from(schema.lead).where(eq(schema.lead.id, c.leadId)).for("update");
    if (!l) return;
    let maxAttempts = 3;
    if (c.campaignId) { const [cm] = await tx.select({ m: schema.campaign.maxAttemptsPerLead }).from(schema.campaign).where(eq(schema.campaign.id, c.campaignId)); if (cm) maxAttempts = cm.m; }
    const o = c.outcome;
    // "Take me off" must reach DNC even if the add_to_dnc tool never ran (LLM skipped it or it failed). Idempotent with the tool. Demo leads only ring a team phone.
    if (o === "removed" && c.source !== "call_me" && c.source !== "seed") await addDncTx(tx, { phoneE164: l.phoneE164, reason: "agent_request", leadId: l.id, callId: c.id, actor: "agent", setLeadRemoved: true });
    const sticky = l.status === "booked" || l.status === "removed";
    let leadStatus: typeof l.status | null = null;
    if (o === "booked") leadStatus = "booked"; else if (o === "removed") leadStatus = "removed"; else if (!sticky) {
      if (o === "callback") leadStatus = "callback"; else if (o === "declined") leadStatus = "declined"; else if (o === "text_sent") leadStatus = "in_progress";
      else if (o === "wrong_number") leadStatus = "exhausted"; else leadStatus = l.attempts >= maxAttempts ? "exhausted" : "in_progress";
    }
    if (c.source === "campaign" || c.source === "call_now") {
      if (leadStatus) await tx.update(schema.lead).set({ status: leadStatus }).where(eq(schema.lead.id, l.id));
    }
    if (c.campaignId) {
      const retry = !TERMINAL.includes(o) && o !== "callback" && l.attempts < maxAttempts;
      const state = o === "callback" ? "pending" : retry ? "pending" : "done";
      await tx.update(schema.campaignLead).set({ state }).where(and(eq(schema.campaignLead.campaignId, c.campaignId), eq(schema.campaignLead.leadId, l.id), inArray(schema.campaignLead.state, ["queued", "dialing", "done", "pending"])));
      await completeCampaignIfDone(c.campaignId, tx);
    }
  });
  void now;
}
export async function completeCampaignIfDone(campaignId: string, exec: Exec = db) {
  const [r] = await exec.select({ n: dsql<number>`count(*)::int` }).from(schema.campaignLead).where(and(eq(schema.campaignLead.campaignId, campaignId), inArray(schema.campaignLead.state, ["pending", "queued", "dialing"])));
  if (r.n === 0) await exec.update(schema.campaign).set({ status: "completed" }).where(and(eq(schema.campaign.id, campaignId), eq(schema.campaign.status, "running")));
}

// ---------- ElevenLabs ingest ----------
const ANALYSIS_OUTCOME: Record<string, Outcome> = {
  booked: "booked", booking: "booked", callback: "callback", call_back: "callback", declined: "declined", not_interested: "declined", voicemail: "voicemail", no_answer: "no_answer",
  busy: "busy", wrong_number: "wrong_number", removed: "removed", dnc: "removed", do_not_call: "removed", text_sent: "text_sent", failed: "failed",
};
const dcValue = (a: Record<string, any>, k: string): string | null => { const v = a?.data_collection_results?.[k]?.value; return v == null || v === "" ? null : String(v); };

export function normalizeAnalysis(raw: Record<string, unknown>) {
  const a = raw as Record<string, any>;
  return {
    summary: typeof a.transcript_summary === "string" ? a.transcript_summary : dcValue(a, "summary"), outcome: dcValue(a, "outcome"), use_case: dcValue(a, "use_case"),
    objection: dcValue(a, "objection"), summary_line: dcValue(a, "summary_line"), callback_note: dcValue(a, "callback_note"), mobile_number: dcValue(a, "mobile_number") ? "captured" : null,
    call_successful: typeof a.call_successful === "string" ? a.call_successful : null,
  };
}

/** Store transcript, analysis, recording reference, QA; derive outcome (analysis only fills what tools/twilio did not). Idempotent; used by webhook, backfill and Re-ingest. */
export async function ingestConversation(callId: string, conv: ConversationData, now = new Date()): Promise<{ outcome: Outcome | null }> {
  const [c] = await db.select().from(schema.call).where(eq(schema.call.id, callId));
  if (!c) return { outcome: null };
  const analysis = normalizeAnalysis(conv.analysis);
  const patch: Partial<Call> = { updatedAt: now };
  if (conv.transcript.length) { patch.transcript = conv.transcript; patch.qaChecks = runQa(conv.transcript); }
  patch.analysis = { ...((c.analysis as object) ?? {}), ...Object.fromEntries(Object.entries(analysis).filter(([, v]) => v != null)) };
  if (conv.durationSec != null) patch.durationSec = conv.durationSec;
  if (conv.startedAtUnix && !c.startedAt) patch.startedAt = new Date(conv.startedAtUnix * 1000);
  // A conversation with audio time or turns means the line was answered (campaign "answered" count and the Floor timer read answeredAt).
  if (!c.answeredAt && ((conv.durationSec ?? 0) > 0 || conv.transcript.length > 0)) {
    patch.answeredAt = conv.startedAtUnix ? new Date(conv.startedAtUnix * 1000) : (c.startedAt ?? now);
    if (!c.startedAt && !patch.startedAt) patch.startedAt = patch.answeredAt;
  }
  if (conv.hasAudio) patch.recordingUrl = `/api/calls/${callId}/recording`;
  if (conv.terminationReason && !c.endedBy) patch.endedBy = /end_call|agent/i.test(conv.terminationReason) ? "agent" : /client|user|disconnect/i.test(conv.terminationReason) ? "user" : "system";
  await db.update(schema.call).set(patch).where(eq(schema.call.id, callId));

  if (conv.status === "done" || conv.status === "failed") {
    const end = c.startedAt && (conv.durationSec ?? c.durationSec) != null ? new Date((patch.startedAt ?? c.startedAt)!.getTime() + (conv.durationSec ?? c.durationSec ?? 0) * 1000) : now;
    await advanceStatus(callId, "ended", { endedAt: c.endedAt ?? end }, db, now);
    if (conv.status === "failed") {
      await setOutcome(callId, "failed", "analysis", now);
      if (conv.terminationReason && isQuotaText(conv.terminationReason)) {
        const note = { failure_reason: "provider_quota", ...(analysis.summary_line ? {} : { summary_line: "Not placed: ElevenLabs credits were used up." }) };
        await db.update(schema.call).set({ analysis: dsql`coalesce(${schema.call.analysis}, '{}'::jsonb) || ${JSON.stringify(note)}::jsonb` }).where(eq(schema.call.id, callId));
        await noteCreditsRefused(now);
      }
    }
    let mapped = analysis.outcome ? ANALYSIS_OUTCOME[analysis.outcome.toLowerCase().replace(/[\s-]+/g, "_")] : undefined;
    // The model's summary can say "booked" after a slot_taken refusal. Only a Booking row makes a call booked (seeds have no real booking); otherwise the lead stays callable and the call is flagged for review.
    if (mapped === "booked" && !c.isSeeded) {
      const [bk] = await db.select({ id: schema.booking.id }).from(schema.booking).where(eq(schema.booking.callId, callId)).limit(1);
      if (!bk) { mapped = "callback"; await db.update(schema.call).set({ analysis: dsql`coalesce(${schema.call.analysis}, '{}'::jsonb) || ${JSON.stringify({ outcome_unverified: "booked" })}::jsonb` }).where(eq(schema.call.id, callId)); }
    }
    if (!mapped) { const [cur] = await db.select({ o: schema.call.outcome }).from(schema.call).where(eq(schema.call.id, callId)); if (!cur.o && conv.status === "done") mapped = conv.transcript.some((t) => t.role === "user") ? "declined" : "no_answer"; }
    if (mapped) await setOutcome(callId, mapped, "analysis", now);
    await finalizeCall(callId, now);
  }
  const [after] = await db.select({ o: schema.call.outcome }).from(schema.call).where(eq(schema.call.id, callId));
  log("call.ingested", { callId, status: conv.status, outcome: after.o });
  return { outcome: after.o };
}

/** Re-fetch conversation from ElevenLabs and ingest again (Re-ingest button, backfill, reconciler). */
export async function reingestCall(callId: string, now = new Date()): Promise<{ ok: boolean; reason?: string }> {
  const { getEleven } = await import("./elevenlabs");
  const [c] = await db.select().from(schema.call).where(eq(schema.call.id, callId));
  if (!c?.elevenConversationId) return { ok: false, reason: "no_conversation" };
  const conv = await getEleven().getConversation(c.elevenConversationId);
  if (!conv) return { ok: false, reason: "not_found" };
  await ingestConversation(callId, conv, now);
  return { ok: true };
}
/** Re-fetch only the recording reference. */
export async function refetchRecording(callId: string): Promise<{ ok: boolean }> {
  const { getEleven } = await import("./elevenlabs");
  const [c] = await db.select().from(schema.call).where(eq(schema.call.id, callId));
  if (!c?.elevenConversationId) return { ok: false };
  const a = await getEleven().getAudio(c.elevenConversationId);
  if (!a) return { ok: false };
  await db.update(schema.call).set({ recordingUrl: `/api/calls/${callId}/recording`, updatedAt: new Date() }).where(eq(schema.call.id, callId));
  return { ok: true };
}

// ---------- reconciler / backfill ----------
const TWILIO_FINAL = ["completed", "busy", "no-answer", "failed", "canceled"];
export type ReconcileResult = "synced" | "live" | "closed";
/** Ask both providers once about one open call and move it forward; closes it only when neither knows it as running. */
export async function reconcileCall(c: Call, now = new Date()): Promise<ReconcileResult> {
  const { getEleven } = await import("./elevenlabs"); const { getTwilio } = await import("./twilio");
  // ElevenLabs outbound calls have no per-call Twilio statusCallback, so a live call can sit in "dialing" with no webhook: ask both providers before giving up on it.
  let resolved = false; let stillLive: "ringing" | "answered" | null = null; let answeredAt: Date | null = null;
  try {
    if (c.twilioCallSid) {
      const t = await getTwilio().fetchCall(c.twilioCallSid);
      if (t && TWILIO_FINAL.includes(t.status)) { await applyTwilioStatus({ callSid: c.twilioCallSid, callStatus: t.status, answeredBy: t.answeredBy, durationSec: t.durationSec }, now); resolved = true; }
      else if (t && t.status === "in-progress") stillLive = "answered";
      else if (t && (t.status === "ringing" || t.status === "queued")) stillLive = "ringing";
    }
    if (c.elevenConversationId) {
      const conv = await getEleven().getConversation(c.elevenConversationId);
      if (conv && (conv.status === "done" || conv.status === "failed")) { await ingestConversation(c.id, conv, now); resolved = true; }
      else if (conv && !resolved && (conv.status === "in_progress" || conv.status === "processing")) { stillLive = "answered"; answeredAt = conv.startedAtUnix ? new Date(conv.startedAtUnix * 1000) : null; }
    }
  } catch (e) { log("reconcile.error", { callId: c.id, err: (e as Error).message.slice(0, 80) }); }
  if (resolved) return "synced";
  if (stillLive) {
    // Not stuck: never time out a call a provider still reports as running. Status only moves forward.
    if (stillLive === "answered") await advanceStatus(c.id, "in_progress", { answeredAt: c.answeredAt ?? answeredAt ?? now, startedAt: c.startedAt ?? answeredAt ?? now }, db, now);
    else await advanceStatus(c.id, "ringing", {}, db, now);
    return "live";
  }
  if (await advanceStatus(c.id, "ended", { endedAt: now, endedBy: c.endedBy ?? "reconciler" }, db, now)) {
    // No provider id at all: the line never connected, so it failed (not "timed out" while waiting for a webhook).
    await setOutcome(c.id, !c.twilioCallSid && !c.elevenConversationId ? "failed" : "timed_out", "reconciler", now); await finalizeCall(c.id, now);
    return "closed";
  }
  return "synced";
}

export async function reconcileStale(now = new Date()): Promise<{ checked: number; synced: number; timedOut: number; live: number }> {
  const s = await getSettings();
  const qCut = new Date(now.getTime() - s.staleQueuedMin * 60_000); const pCut = new Date(now.getTime() - s.staleInProgressMin * 60_000);
  const stale = await db.select().from(schema.call).where(or(
    and(inArray(schema.call.status, ["queued", "dialing", "ringing"]), lt(schema.call.createdAt, qCut)),
    and(eq(schema.call.status, "in_progress"), lt(dsql`coalesce(${schema.call.answeredAt}, ${schema.call.startedAt}, ${schema.call.createdAt})`, dsql`${pCut.toISOString()}::timestamptz`)),
    earlyStaleSql(now),
  )).limit(50);
  let synced = 0, timedOut = 0, live = 0;
  for (const c of stale) { const r = await reconcileCall(c, now); if (r === "synced") synced++; else if (r === "live") live++; else timedOut++; }
  return { checked: stale.length, synced, timedOut, live };
}

/** Ended calls missing transcript or recording: refetch. Ended with no outcome for a long time: timed_out. */
export async function backfillCalls(now = new Date()): Promise<{ checked: number; fixed: number; timedOut: number }> {
  const since = new Date(now.getTime() - 24 * 3600_000); const settle = new Date(now.getTime() - 2 * 60_000);
  const rows = await db.select().from(schema.call).where(and(
    eq(schema.call.status, "ended"), eq(schema.call.isSeeded, false), gt(schema.call.createdAt, since), lt(schema.call.updatedAt, settle),
    or(isNull(schema.call.transcript), isNull(schema.call.recordingUrl), isNull(schema.call.outcome)),
    dsql`${schema.call.elevenConversationId} is not null`,
  )).limit(30);
  let fixed = 0, timedOut = 0;
  for (const c of rows) {
    const r = await reingestCall(c.id, now).catch(() => ({ ok: false }));
    if (r.ok) fixed++;
    const [cur] = await db.select({ o: schema.call.outcome }).from(schema.call).where(eq(schema.call.id, c.id));
    if (!cur.o && now.getTime() - c.createdAt.getTime() > 30 * 60_000) { await setOutcome(c.id, "timed_out", "reconciler", now); await finalizeCall(c.id, now); timedOut++; }
  }
  return { checked: rows.length, fixed, timedOut };
}
