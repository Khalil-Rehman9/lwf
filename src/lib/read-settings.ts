/** Settings read models (redesign phase 8): ready-for-live checklist, minutes, booked rate per script, script-test results, team. Masked only. */
import { and, desc, eq, gte, inArray, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { can } from "./rbac";
import { getSettings, envFlags } from "./settings";
import { minutesUsedThisMonth } from "./calls";

export type ReadyItem = { key: string; ok: boolean; title: string; detail: string };
export type ReadyInput = {
  callable: number; callableWithConsent: number; nationalDncChecked: boolean;
  callbackNumber: boolean; infoLink: boolean; bookingLink: boolean;
  activeVersions: { variant: string; version: string }[]; tenDlcApproved: boolean; outboundEnvLive: boolean;
};
/**
 * Ready-for-live checklist. Informational: the server only gates LIVE on the env layer and the typed confirm (setMode).
 * Every item comes from data the app has; nothing is assumed done.
 */
export function readyChecklist(i: ReadyInput): ReadyItem[] {
  const links = [i.callbackNumber && "callback number", i.infoLink && "info link", i.bookingLink && "booking link"].filter(Boolean).length;
  const vA = i.activeVersions.find((v) => v.variant === "A"); const vB = i.activeVersions.find((v) => v.variant === "B");
  return [
    { key: "consent", ok: i.callableWithConsent === i.callable, title: "Consent on every callable lead", detail: i.callable === 0 ? "No callable leads yet" : `${i.callableWithConsent} of ${i.callable} have a source and date` },
    { key: "dnc", ok: i.nationalDncChecked, title: "Do not call list checked", detail: i.nationalDncChecked ? "National + internal list" : "Internal list checked before every dial · national registry not connected yet" },
    { key: "links", ok: links === 3, title: "Callback number and links set", detail: links === 3 ? "Callback number, info link and booking link" : `${links} of 3 set (callback number, info link, booking link)` },
    { key: "agent", ok: !!vA && !!vB, title: "Agent synced for both scripts", detail: vA && vB ? `A ${vA.version} · B ${vB.version} active` : `No active version for script ${[!vA && "A", !vB && "B"].filter(Boolean).join(" and ")}` },
    { key: "ten_dlc", ok: i.tenDlcApproved, title: "10DLC registration approved", detail: i.tenDlcApproved ? "Marked approved by an admin" : "Not approved yet · texts stay queued" },
    { key: "env", ok: i.outboundEnvLive, title: "OUTBOUND_MODE env is live", detail: i.outboundEnvLive ? "Set on the server" : "Set on the server (Vercel env). Without it Live stays off." },
  ];
}

const PERSONAS = ["warm", "busy", "hostile", "voicemail"] as const;
const DIALER_KEYS = ["maxConcurrent", "minutesCapMonth", "windowStartHour", "windowEndHour", "cooldownHours", "staleQueuedMin", "staleInProgressMin", "callbackNumber", "infoLink", "bookingLink"];

/** Everything Settings shows beyond settingsView. Any signed-in role; the team list is admin only. */
export async function settingsExtras(s: Session, now = new Date()) {
  guard(s, "view");
  const st = await getSettings(); const env = envFlags();
  const real = and(dsql`(${schema.lead.sourceFile} is null or ${schema.lead.sourceFile} not in ('call_me','seed'))`, eq(schema.lead.approved, true), eq(schema.lead.suppressed, false));
  const since30 = new Date(now.getTime() - 30 * 86400_000);
  const [[leads], versions, minutes, rates, seeds, [saved], [voiceHook], users] = await Promise.all([
    db.select({ callable: dsql<number>`count(*)::int`, consent: dsql<number>`count(*) filter (where ${schema.lead.consent} and ${schema.lead.consentSource} is not null and ${schema.lead.consentAt} is not null)::int` }).from(schema.lead).where(real),
    db.select({ variant: schema.agentVersion.variant, version: schema.agentVersion.version }).from(schema.agentVersion).where(eq(schema.agentVersion.active, true)),
    minutesUsedThisMonth(now),
    db.select({ variant: schema.call.variant, calls: dsql<number>`count(*)::int`, booked: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int` }).from(schema.call)
      .where(and(eq(schema.call.isSeeded, false), eq(schema.call.status, "ended"), gte(schema.call.createdAt, since30))).groupBy(schema.call.variant),
    db.selectDistinctOn([schema.lead.ownerNames], { name: schema.lead.ownerNames, outcome: schema.call.outcome, status: schema.call.status, at: schema.call.createdAt, variant: schema.call.variant })
      .from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId))
      .where(and(eq(schema.call.source, "seed"), inArray(schema.lead.ownerNames, PERSONAS.map((p) => `Seed ${p}`)))).orderBy(schema.lead.ownerNames, desc(schema.call.createdAt)),
    db.select({ actor: schema.auditLog.actor, at: schema.auditLog.at }).from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "setting.update"), inArray(schema.auditLog.entity, DIALER_KEYS.map((k) => `setting:${k}`)))).orderBy(desc(schema.auditLog.at)).limit(1),
    db.select({ at: dsql<string | null>`to_char(max(${schema.webhookEvent.receivedAt}) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')` }).from(schema.webhookEvent).where(eq(schema.webhookEvent.provider, "twilio-voice")),
    can(s.role, "audit_view") ? db.select({ username: schema.user.username, role: schema.user.role }).from(schema.user).orderBy(schema.user.username) : Promise.resolve(null),
  ]);
  const ready = readyChecklist({
    callable: leads.callable, callableWithConsent: leads.consent, nationalDncChecked: false,
    callbackNumber: !!st.callbackNumber, infoLink: !!st.infoLink, bookingLink: !!st.bookingLink,
    activeVersions: versions, tenDlcApproved: st.smsReadiness?.tenDlcApproved === true, outboundEnvLive: env.outboundLive,
  });
  return {
    ready, minutesUsed: minutes,
    bookedRate: (["A", "B"] as const).map((v) => { const r = rates.find((x) => x.variant === v); return { variant: v, calls: r?.calls ?? 0, booked: r?.booked ?? 0, rate: r?.calls ? Math.round((r.booked / r.calls) * 100) : null }; }),
    scriptTests: Object.fromEntries(PERSONAS.map((p) => { const r = seeds.find((x) => x.name === `Seed ${p}`); return [p, r ? { outcome: r.outcome, status: r.status, at: r.at.toISOString(), variant: r.variant } : null]; })) as Record<(typeof PERSONAS)[number], { outcome: string | null; status: string; at: string; variant: string } | null>,
    dialerSaved: saved ? { actor: saved.actor, at: saved.at.toISOString() } : null,
    voiceWebhookAt: voiceHook?.at ? new Date(voiceHook.at).toISOString() : null,
    users,
  };
}
