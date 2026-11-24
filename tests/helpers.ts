import { sql, db, schema } from "@/db";
import type { Session } from "@/lib/auth";
import type { Role } from "@/lib/rbac";
import { usFederalHolidays } from "@/lib/holidays";
import { firstNamesFrom } from "@/lib/names";
import { setSetting } from "@/lib/settings";
import { mockEleven } from "@/lib/elevenlabs";
import { mockTwilio, signTwilio } from "@/lib/twilio";
import { signEleven } from "@/lib/webhooks";
import { offeredSlots } from "@/lib/availability";

export const TEST_NUMBERS = ["+12025550101", "+12025550102"];
export const sess = (role: Role): Session => ({ userId: `u-${role}`, username: role, role });
export const NOW = new Date("2026-12-08T19:00:00Z"); // Tue 11:00 PST, inside window, no holiday

export async function resetDb() {
  await sql.unsafe(`truncate table "user","lead","campaign","campaign_lead","agent_version","call","tool_call","webhook_event","sms","booking","availability","holiday","dnc","setting","audit_log","cron_run","cron_lock","import_batch","rate_limit" restart identity cascade`);
}
export async function seedBasics(opts: { killSwitch?: boolean } = {}) {
  for (let weekday = 1; weekday <= 5; weekday++) await db.insert(schema.availability).values({ weekday, start: "10:00", end: "16:00", type: "open" });
  for (const yr of [2026, 2027]) for (const [date, name] of usFederalHolidays(yr)) await db.insert(schema.holiday).values({ date, name }).onConflictDoNothing();
  await setSetting("test", "testNumbers", TEST_NUMBERS);
  await setSetting("test", "killSwitch", opts.killSwitch ?? false);
  await setSetting("test", "callbackNumber", "+18185550100");
  await setSetting("test", "infoLink", "https://lwf.example/info");
  await setSetting("test", "bookingLink", "https://lwf.example/book");
}
let n = 0;
export async function mkLead(over: Partial<typeof schema.lead.$inferInsert> = {}) {
  n++;
  const owner = over.ownerNames ?? `Test Owner${n}`;
  const [l] = await db.insert(schema.lead).values({
    ownerNames: owner, firstNames: firstNamesFrom(owner), address: `${100 + n} Main St`, city: "Calabasas", zip: "91302",
    phoneE164: `+1818555${String(1000 + n)}`, phoneType: "cell", suppressed: false, consent: true, approved: true, avm: 2000000, totalDebt: 1000000, equity: 1000000, ltv: 50,
    ...over,
  }).returning();
  return l;
}

export function resetMocks() { mockEleven.reset(); mockTwilio.reset(); }

let c = 0;
/** Insert a call row directly (for tests that drive tools, webhooks or reconciliation without the dispatcher). */
export async function mkCall(lead: { id: string }, over: Partial<typeof schema.call.$inferInsert> = {}) {
  c++;
  const slots = await offeredSlots(2, NOW);
  const [row] = await db.insert(schema.call).values({
    leadId: lead.id, source: "campaign", variant: "A", dialedNumber: TEST_NUMBERS[0], mode: "test", idempotencyKey: `t:${Date.now()}:${c}:${Math.random()}`,
    status: "in_progress", elevenConversationId: `conv_t_${c}_${Math.random().toString(36).slice(2, 8)}`, twilioCallSid: `CAt${c}${Math.random().toString(36).slice(2, 8)}`,
    offeredSlots: slots.map((d) => d.toISOString()), createdAt: NOW, updatedAt: NOW, startedAt: NOW, answeredAt: NOW, ...over,
  }).returning();
  return row;
}

export const form = (params: Record<string, string>) => new URLSearchParams(params).toString();
/** Signed Twilio webhook: returns the raw body and the signature header for the exact public URL. */
export function twilioReq(path: string, params: Record<string, string>) { return { raw: form(params), sig: signTwilio(path, params) }; }
/** Signed ElevenLabs post-call webhook. */
export function elevenReq(type: string, data: Record<string, unknown>, now = NOW) {
  const raw = JSON.stringify({ type, event_timestamp: Math.floor(now.getTime() / 1000), data });
  return { raw, sig: signEleven(raw, Math.floor(now.getTime() / 1000)) };
}
export const countRows = async (table: string) => Number((await sql.unsafe(`select count(*)::int as n from "${table}"`))[0].n);
