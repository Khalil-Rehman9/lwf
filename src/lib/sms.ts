import { and, desc, eq, inArray, or, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSettings, envFlags, effectiveMode } from "./settings";
import { getTwilio, publicUrl } from "./twilio";
import { isDnc, addDncTx } from "./dnc";
import { maskPhone } from "./mask";
import { toE164 } from "./phone";
import { sha256, log } from "./util";
import { env } from "./env";

export const STOP_WORDS = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"] as const;
/** Free text is an opt-out only for these unambiguous phrasings; anything vaguer stays "other" for a person to read. */
const STOP_PHRASES = [
  /^(please\s+)?(stop|quit|unsubscribe)(\s+(it|now|please|all))*$/,
  /\b(stop|quit|cease)\s+(all\s+)?(texting|texts?|messag(?:es|ing)|calling|calls?|contacting|sending|emailing)\b/,
  /\b(do\s*not|don'?t|dont)\s+(text|message|call|contact)\s+me\b/,
  /\b(remove|take)\s+me\s+(off|from)\b/,
  /\bopt(?:ed)?[\s-]*out\b/, /\bunsubscribe\b/, /\brevoke\b.*\bconsent\b/,
];
/** The carrier keywords, ignoring case, spaces and punctuation ("Opt-out", "stop all!"). */
export const isStopKeyword = (body: string) => (STOP_WORDS as readonly string[]).includes(body.toUpperCase().replace(/[^A-Z0-9]/g, ""));
export const classifyInbound = (body: string): "stop" | "help" | "other" => {
  const t = body.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'");
  if (isStopKeyword(body) || STOP_PHRASES.some((r) => r.test(t))) return "stop";
  const w = body.trim().toUpperCase().replace(/[.!\s]+$/g, "");
  return w === "HELP" || w === "INFO" ? "help" : "other";
};

/** Spec 7.5 template. Always ends with the opt-out line. */
export function renderSummarySms(i: { firstName?: string | null; infoLink: string; bookingLink: string }): string {
  const name = i.firstName?.trim() ? i.firstName.trim() : "there";
  return `Hi ${name}, Reconnect (an AI assistant for Light Work Finance). As promised, here's the short summary on using home equity without touching your first-mortgage rate: ${i.infoLink}. Our team can walk you through it in 10 minutes: ${i.bookingLink}. Reply STOP to opt out.`;
}

export type SmsReadiness = { ready: boolean; checks: { key: string; ok: boolean; detail: string }[] };
/** All must pass before SMS sending can be switched on. */
export async function smsReadiness(): Promise<SmsReadiness> {
  const s = await getSettings();
  const base = env("APP_BASE_URL") ?? "";
  const checks = [
    { key: "messaging_service", ok: !!env("TWILIO_MESSAGING_SERVICE_SID"), detail: "TWILIO_MESSAGING_SERVICE_SID is set" },
    { key: "twilio_credentials", ok: !!env("TWILIO_ACCOUNT_SID") && !!env("TWILIO_AUTH_TOKEN"), detail: "Twilio account SID and auth token are set" },
    { key: "ten_dlc_approved", ok: s.smsReadiness?.tenDlcApproved === true, detail: "10DLC campaign marked approved by an admin" },
    { key: "webhook_urls", ok: /^https:\/\//.test(base), detail: "APP_BASE_URL is a public https URL (inbound + status webhooks)" },
    { key: "links", ok: !!s.infoLink && !!s.bookingLink, detail: "info link and booking link are set" },
  ];
  return { ready: checks.every((c) => c.ok), checks };
}

export type SendSmsInput = { callId?: string | null; leadId?: string | null; to: string; body: string; leadPhone?: string | null; idempotencyKey: string };
export type SendSmsResult = { id: string; status: typeof schema.sms.$inferSelect["status"]; reason?: string; existing?: boolean };

/**
 * Send (or log) one outbound SMS. Never sent unless SMS is enabled, the kill switch is off and neither number is on DNC.
 * Idempotent on idempotencyKey (unique index): the row is claimed BEFORE the provider call, so a retry or a race never sends twice.
 */
export async function sendSms(i: SendSmsInput): Promise<SendSmsResult> {
  const s = await getSettings();
  const blockedDnc = await isDnc([i.to, ...(i.leadPhone ? [i.leadPhone] : [])]);
  let status: SendSmsResult["status"] = "queued"; let reason: string | undefined;
  if (blockedDnc) { status = "failed"; reason = "dnc"; }
  else if (s.killSwitch !== false) { status = "logged_only"; reason = "kill_switch"; }
  else if (!s.smsEnabled) { status = "logged_only"; reason = "sms_disabled"; }
  const [row] = await db.insert(schema.sms).values({ callId: i.callId ?? null, leadId: i.leadId ?? null, to: i.to, from: null, body: i.body, direction: "out", status, idempotencyKey: i.idempotencyKey })
    .onConflictDoNothing({ target: schema.sms.idempotencyKey }).returning({ id: schema.sms.id });
  if (!row) {
    const [ex] = await db.select().from(schema.sms).where(eq(schema.sms.idempotencyKey, i.idempotencyKey));
    return { id: ex.id, status: ex.status, existing: true };
  }
  log("sms.out", { smsId: row.id, callId: i.callId ?? null, status, reason: reason ?? null });
  if (status !== "queued") return { id: row.id, status, reason };
  try {
    const r = await getTwilio().sendSms({ to: i.to, body: i.body, statusCallback: publicUrl("/api/webhooks/twilio-sms-status"), idempotencyKey: i.idempotencyKey });
    await db.update(schema.sms).set({ status: r.status, twilioSid: r.sid }).where(eq(schema.sms.id, row.id));
    return { id: row.id, status: r.status };
  } catch (e) {
    log("sms.error", { callId: i.callId ?? null, err: (e as Error).message.slice(0, 80) });
    await db.update(schema.sms).set({ status: "failed" }).where(eq(schema.sms.id, row.id));
    return { id: row.id, status: "failed", reason: "provider_error" };
  }
}

const SMS_RANK: Record<string, number> = { logged_only: 0, queued: 1, sent: 2, delivered: 3, failed: 3, undelivered: 3, received: 0 };
/** Twilio status callback: statuses never go backwards. */
export async function applySmsStatus(sid: string, status: string): Promise<{ matched: boolean; changed: boolean }> {
  const st = status.toLowerCase() === "sending" ? "queued" : status.toLowerCase();
  if (!(st in SMS_RANK)) return { matched: false, changed: false };
  const [row] = await db.select().from(schema.sms).where(eq(schema.sms.twilioSid, sid));
  if (!row) return { matched: false, changed: false };
  const allowed = (Object.keys(SMS_RANK) as string[]).filter((k) => SMS_RANK[k] < SMS_RANK[st]);
  const r = await db.update(schema.sms).set({ status: st as never }).where(and(eq(schema.sms.id, row.id), inArray(schema.sms.status, allowed as never))).returning({ id: schema.sms.id });
  return { matched: true, changed: r.length > 0 };
}

export const helpReply = (callbackNumber: string) => `Light Work Finance: loan officer Tal Topel's team. Questions? Call ${callbackNumber || "us"}. Reply STOP to opt out.`;

/** Inbound SMS: STOP words -> DNC (sms_stop) + lead suppressed; HELP -> reply. Returns TwiML. */
export async function handleInboundSms(i: { from: string; body: string; messageSid: string }): Promise<{ kind: "stop" | "help" | "other"; twiml: string; leadsSuppressed: number }> {
  const from = toE164(i.from) ?? i.from;
  const kind = classifyInbound(i.body);
  const s = await getSettings();
  await db.transaction(async (tx) => {
    const [prev] = await tx.select({ leadId: schema.sms.leadId }).from(schema.sms).where(and(eq(schema.sms.to, from), eq(schema.sms.direction, "out"))).orderBy(desc(schema.sms.createdAt)).limit(1);
    await tx.insert(schema.sms).values({ leadId: prev?.leadId ?? null, to: "inbound", from: null, body: kind === "help" || isStopKeyword(i.body) ? i.body.trim().slice(0, 40) : kind === "stop" ? "[opt-out message]" : "[inbound message]", direction: "in", status: "received", twilioSid: i.messageSid });
  });
  if (kind === "stop") {
    const n = await db.transaction(async (tx) => {
      const leads = await tx.select().from(schema.lead).where(or(eq(schema.lead.phoneE164, from), eq(schema.lead.mobileCaptured, from), dsql`${from} = any(${schema.lead.altPhones})`));
      const [prev] = await tx.select({ leadId: schema.sms.leadId }).from(schema.sms).where(and(eq(schema.sms.to, from), eq(schema.sms.direction, "out"))).orderBy(desc(schema.sms.createdAt)).limit(1);
      const ids = new Set(leads.map((l) => l.id)); if (prev?.leadId) ids.add(prev.leadId);
      // TEST mode only: a team test phone must never end up on DNC (the tester's own Call me would be refused). In LIVE every STOP is honoured.
      const testMode = effectiveMode(s) === "test";
      const isTeamTest = (n: string) => testMode && s.testNumbers.includes(n);
      await addDncTx(tx, { phoneE164: from, reason: "sms_stop", leadId: prev?.leadId ?? leads[0]?.id ?? null, actor: "twilio-sms", skipNumberRow: isTeamTest(from) });
      for (const id of ids) {
        const [l] = await tx.select().from(schema.lead).where(eq(schema.lead.id, id));
        if (!l) continue;
        // Call me / seed demo leads exist only to ring a team phone: leave them alone when that phone sent the STOP.
        if (isTeamTest(from) && (l.sourceFile === "call_me" || l.sourceFile === "seed")) continue;
        await addDncTx(tx, { phoneE164: l.phoneE164, reason: "sms_stop", leadId: l.id, actor: "twilio-sms", skipNumberRow: isTeamTest(l.phoneE164) });
      }
      return ids.size;
    });
    log("sms.stop", { from: maskPhone(from), leads: n });
    return { kind, twiml: "<Response/>", leadsSuppressed: n };
  }
  if (kind === "help") return { kind, twiml: `<Response><Message>${escapeXml(helpReply(s.callbackNumber))}</Message></Response>`, leadsSuppressed: 0 };
  return { kind, twiml: "<Response/>", leadsSuppressed: 0 };
}
const escapeXml = (t: string) => t.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
export const hashBody = (b: string) => sha256(b).slice(0, 12);
void envFlags;
