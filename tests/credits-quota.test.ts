/** ElevenLabs credits: detection, cached plan reading, banners and Health, and what each dial path does when credits are gone. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { callMe, createCampaign, startSeed } from "@/lib/actions-core";
import { runDispatch } from "@/lib/dispatcher";
import { creditCheckIfDue, creditState, creditView, noteCreditsRefused, runChecksNow, runCreditCheck, CREDITS_EXHAUSTED_TEXT } from "@/lib/credits";
import { classifyDialError, ElevenHttpError, mockEleven, RealEleven } from "@/lib/elevenlabs";
import { healthView, shellView } from "@/lib/queries";
import { ingestConversation } from "@/lib/calls";
import { dialFailText } from "@/components/format";
import { getSettings } from "@/lib/settings";
import { GET as reconcileRoute } from "@/app/api/cron/reconcile/route";
import { countRows, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const admin = sess("admin"), op = sess("operator");
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);
const plan = (used: number, limit = 40_000) => ({ used, limit, resetUnix: Math.floor(Date.UTC(2026, 11, 20) / 1000) });
const quotaError = () => new ElevenHttpError("POST", "/v1/convai/twilio/outbound-call", 402);
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
afterEach(() => { process.env.DIALER_ENABLED = "true"; vi.unstubAllGlobals(); delete process.env.ELEVENLABS_API_KEY; });

describe("detecting an out-of-credits refusal", () => {
  it("402, quota text in the error body and insufficient credits are quota; ordinary 429 and 5xx are not", () => {
    expect(classifyDialError(quotaError())).toBe("quota");
    expect(classifyDialError(new ElevenHttpError("POST", "/x", 401, '{"detail":{"status":"quota_exceeded","message":"You have 0 credits remaining"}}'))).toBe("quota");
    expect(classifyDialError(new ElevenHttpError("POST", "/x", 422, '{"detail":"insufficient credits"}'))).toBe("quota");
    expect(classifyDialError(new ElevenHttpError("POST", "/x", 429, '{"detail":{"status":"too_many_concurrent_requests"}}')), "rate limit stays retryable").toBe("refused");
    expect(classifyDialError(new ElevenHttpError("POST", "/x", 503))).toBe("refused"); expect(classifyDialError(new ElevenHttpError("POST", "/x", 422))).toBe("rejected");
    expect(quotaError().message, "the error text carries no body or key").not.toMatch(/quota|key/i);
  });
  it("the real client reads the error body once to tell quota from other 4xx, without any network", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"detail":{"status":"quota_exceeded"}}', { status: 401 })));
    const e = await new RealEleven("k").outboundCall({ agentId: "a", phoneNumberId: "p", toNumber: "+12025550101", dynamicVariables: {}, idempotencyKey: "i" }).catch((x) => x);
    expect(classifyDialError(e)).toBe("quota");
  });
  it("reading the plan: numbers parsed from the subscription; no permission, odd shape or network error are unknown, never an alarm", async () => {
    const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
    answer(200, { character_count: 40000, character_limit: 40000, next_character_count_reset_unix: 1_800_000_000 });
    expect(await new RealEleven("k").getCredits()).toEqual({ used: 40000, limit: 40000, resetUnix: 1_800_000_000, tier: null });
    answer(200, { character_count: 1, character_limit: 10, tier: "creator" });
    expect(await new RealEleven("k").getCredits()).toMatchObject({ tier: "creator" }); // shown on the Capacity panel
    answer(403, { detail: { status: "missing_permissions" } }); expect(await new RealEleven("k").getCredits()).toBeNull();
    answer(200, { tier: "starter" }); expect(await new RealEleven("k").getCredits()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network down"); })); expect(await new RealEleven("k").getCredits()).toBeNull();
  });
});

describe("cached plan state", () => {
  it("ok, warn at 80 percent, critical at 100 percent; unknown when the key cannot read the plan", async () => {
    mockEleven.credits = plan(8_000); expect(await runCreditCheck(NOW)).toBe("ok");
    mockEleven.credits = plan(32_000); expect(await runCreditCheck(NOW)).toBe("warn");
    mockEleven.credits = plan(40_000); expect(await runCreditCheck(NOW)).toBe("critical");
    expect(creditView((await getSettings()).elevenCredits, NOW)).toMatchObject({ state: "critical", used: 40_000, limit: 40_000, pct: 100, resetPT: "Dec 19" });
  });
  it("an unreadable plan keeps the last numbers and raises no alarm on its own", async () => {
    mockEleven.credits = null; expect(await runCreditCheck(NOW)).toBe("unknown"); expect((await getSettings()).elevenCredits).toBeNull();
    mockEleven.credits = plan(8_000); await runCreditCheck(NOW); mockEleven.credits = null;
    expect(await runCreditCheck(min(5)), "still the last known value").toBe("ok");
  });
  it("the cron check runs every 15 minutes, and every minute while credits are out so a top-up is noticed", async () => {
    mockEleven.credits = plan(8_000); await creditCheckIfDue(NOW);
    mockEleven.credits = plan(40_000); expect(await creditCheckIfDue(min(10)), "cached, no read").toBe("ok");
    expect(await creditCheckIfDue(min(16))).toBe("critical");
    mockEleven.credits = plan(1_000); expect(await creditCheckIfDue(min(16.5)), "under a minute: cached").toBe("critical");
    expect(await creditCheckIfDue(min(18)), "topped up and noticed").toBe("ok");
  });
  it("the reconcile cron route performs the check", async () => {
    mockEleven.credits = plan(40_000);
    const res = await reconcileRoute(new Request("http://x/api/cron/reconcile", { headers: { authorization: "Bearer cron-test" } })); expect(res.status).toBe(200);
    expect(creditState((await getSettings()).elevenCredits, new Date())).toBe("critical");
  });
  it("a refused dial is remembered even when the plan is unreadable, expires after an hour, and a later read with credits clears it", async () => {
    await noteCreditsRefused(NOW); const s = () => getSettings().then((x) => x.elevenCredits);
    expect(creditState(await s(), min(5))).toBe("critical"); expect(creditState(await s(), min(61))).toBe("unknown");
    await noteCreditsRefused(NOW); mockEleven.credits = plan(1_000); await runCreditCheck(min(2));
    expect(creditState(await s(), min(3))).toBe("ok"); expect((await s())!.exhaustedAt).toBeNull();
  });
});

describe("what the people see", () => {
  it("Health lists the credits row and an alert; All clear needs credits to be fine; unknown raises nothing", async () => {
    mockEleven.credits = plan(8_000); await runCreditCheck(NOW);
    expect(await healthView(admin, NOW)).toMatchObject({ credits: { state: "ok", used: 8_000, limit: 40_000 }, alerts: expect.not.arrayContaining([expect.objectContaining({ code: "eleven_credits" })]) });
    mockEleven.credits = plan(34_000); await runCreditCheck(NOW);
    const warn = await healthView(admin, NOW); expect(warn.alerts.map((a) => a.code)).toContain("eleven_credits_low"); expect(warn.ok).toBe(false);
    mockEleven.credits = plan(40_000); await runCreditCheck(NOW);
    const out = await healthView(admin, NOW); expect(out.alerts.find((a) => a.code === "eleven_credits")?.message).toBe("ElevenLabs credits are used up. Calls will fail until you top up."); expect(out.ok).toBe(false);
  });
  it("without a readable plan Health shows no credit alert", async () => {
    mockEleven.credits = null; await runCreditCheck(NOW);
    const h = await healthView(admin, NOW); expect(h.credits.state).toBe("unknown"); expect(h.alerts.map((a) => a.code)).not.toContain("eleven_credits");
  });
  it("the shell banner state follows the credits for every role; Run checks now refreshes them and needs the Health permission", async () => {
    expect((await shellView(sess("viewer"), NOW)).credits).toBe("unknown");
    mockEleven.credits = plan(40_000); expect(await runChecksNow(admin, NOW)).toBe("critical");
    expect((await shellView(sess("viewer"), NOW)).credits).toBe("critical");
    await expect(runChecksNow(sess("viewer"), NOW)).rejects.toThrow(/Forbidden/);
  });
  it("the API key never reaches the Health or shell data", async () => {
    process.env.ELEVENLABS_API_KEY = "sk_secret_value_123"; mockEleven.credits = plan(40_000); await runCreditCheck(NOW);
    expect(JSON.stringify([await healthView(admin, NOW), await shellView(admin, NOW), (await getSettings()).elevenCredits])).not.toContain("sk_secret_value_123");
  });
});

describe("dialing without credits", () => {
  const startCampaign = async () => { const lead = await mkLead(); const k = await createCampaign(op, { name: "q", variantMode: "A", start: true, cellOnly: false }); return { lead, k }; };
  it("a refused dial stops the tick, gives the attempt back, creates no failed call and raises the alert", async () => {
    await mkLead(); const { lead, k } = await startCampaign();
    mockEleven.failNextDial = quotaError();
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "provider_quota" });
    expect(await countRows("call"), "no failed call row").toBe(0);
    const [l] = await db.select().from(schema.lead).where(eq(schema.lead.id, lead.id)); expect(l).toMatchObject({ attempts: 0, lastCalledAt: null });
    expect((await db.select().from(schema.campaignLead).where(eq(schema.campaignLead.campaignId, k.id))).every((r) => r.state === "pending"), "rows stay pending").toBe(true);
    expect((await healthView(admin, NOW)).credits.state).toBe("critical");
    expect(await runDispatch(NOW), "the next tick tries again and works once credits are back").toMatchObject({ dialed: 2 });
  });
  it("Call me, Call now and seeds answer with the friendly sentence, not a failed call", async () => {
    mockEleven.failNextDial = quotaError();
    expect(await callMe(op, "Vin", "(818) 555-0177", "A", NOW)).toEqual({ ok: false, skipReason: "provider_quota" });
    expect(dialFailText("provider_quota")).toBe(CREDITS_EXHAUSTED_TEXT); expect(await countRows("call")).toBe(0);
    mockEleven.credits = plan(40_000); await runCreditCheck(NOW);
    expect(await callMe(op, "Vin", "(818) 555-0178", "A", NOW)).toEqual({ ok: false, skipReason: "provider_quota" });
    expect(await startSeed(op, "warm", "A", NOW)).toEqual({ ok: false, skipReason: "provider_quota" });
    expect(mockEleven.dials, "nothing was dialed once the plan is read as empty").toHaveLength(0);
  });
  it("a plan read as empty blocks the whole tick before any reservation; once topped up dialing resumes", async () => {
    await startCampaign(); mockEleven.credits = plan(40_000); await runCreditCheck(NOW);
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "provider_quota" }); expect(await countRows("call")).toBe(0);
    mockEleven.credits = plan(2_000); await runCreditCheck(min(2));
    expect(await runDispatch(min(2))).toMatchObject({ dialed: 1 });
  });
  it("a plan that cannot be read never stops a dial", async () => {
    await startCampaign(); mockEleven.credits = null; await runCreditCheck(NOW);
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 1 });
  });
  it("a call that already failed for credits is outcome failed with the cause on the call", async () => {
    const c = await mkCall(await mkLead(), { status: "dialing" });
    await ingestConversation(c.id, { conversationId: c.elevenConversationId!, status: "failed", transcript: [], analysis: {}, durationSec: 0, startedAtUnix: null, hasAudio: false, terminationReason: "quota_exceeded: no credits" }, NOW);
    const [row] = await db.select().from(schema.call).where(eq(schema.call.id, c.id));
    expect(row).toMatchObject({ status: "ended", outcome: "failed", analysis: { failure_reason: "provider_quota", summary_line: "Not placed: ElevenLabs credits were used up." } });
    expect((await healthView(admin, NOW)).credits.state).toBe("critical");
  });
});
