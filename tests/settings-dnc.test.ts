/** Redesign phase 8: typed LIVE confirm and DNC removal reason enforced on the server; new read models for DNC, Settings, Health, QA, Account. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { issueToken } from "@/lib/auth";
import { ForbiddenError } from "@/lib/rbac";
import * as actions from "@/lib/actions-core";
import { getSettings } from "@/lib/settings";
import { dncAddedBy, dncCsv, dncView } from "@/lib/read-dnc";
import { readyChecklist, settingsExtras, type ReadyInput } from "@/lib/read-settings";
import { accountView, auditCsv, auditView, fillBuckets, healthExtras, nextRunIn, qaExtras } from "@/lib/read-monitor";
import { passwordRules, passwordStrength } from "@/lib/password-rules";
import { mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (jar.value && n === "alex_session" ? { value: jar.value } : undefined), set: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const env0 = process.env.OUTBOUND_MODE;
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); jar.value = undefined; });
afterEach(() => { process.env.OUTBOUND_MODE = env0; });
const as = async (role: "admin" | "operator" | "viewer") => { jar.value = await issueToken(sess(role)); };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("switch to LIVE needs the typed word, on the server", () => {
  it("setMode rejects live without LIVE, even with the env layer live", async () => {
    process.env.OUTBOUND_MODE = "live";
    const a = sess("admin");
    for (const bad of [undefined, "", "live", "Live", "LIVE!", "yes"]) await expect(actions.setMode(a, "live", bad)).rejects.toThrow(/Type LIVE/);
    expect((await getSettings()).mode).toBe("test");
    expect((await actions.setMode(a, "live", "LIVE")).mode).toBe("live");
    expect((await getSettings()).mode).toBe("live");
    expect((await actions.setMode(a, "test")).mode).toBe("test"); // back to test needs no word
  });
  it("the env layer and the role still apply with the word typed", async () => {
    process.env.OUTBOUND_MODE = "test";
    await expect(actions.setMode(sess("admin"), "live", "LIVE")).rejects.toThrow(/OUTBOUND_MODE/);
    process.env.OUTBOUND_MODE = "live";
    await expect(actions.setMode(sess("operator"), "live", "LIVE")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getSettings()).mode).toBe("test");
  });
  it("modeAction (the server action the modal posts to) refuses a missing or wrong word", async () => {
    process.env.OUTBOUND_MODE = "live";
    const { modeAction } = await import("@/app/actions/settings");
    await as("admin");
    expect(await modeAction(fd({ on: "true" }))).toMatchObject({ ok: false, error: expect.stringMatching(/Type LIVE/) });
    expect(await modeAction(fd({ on: "true", confirm: "live" }))).toMatchObject({ ok: false });
    expect((await getSettings()).mode).toBe("test");
    expect(await modeAction(fd({ on: "true", confirm: "LIVE" }))).toMatchObject({ ok: true });
    expect((await getSettings()).mode).toBe("live");
    await as("operator");
    expect(await modeAction(fd({ on: "false" }))).toMatchObject({ ok: false, error: expect.stringMatching(/role/) });
  });
});

describe("DNC removal needs a reason, on the server", () => {
  it("removeDncAction refuses a blank or too-short reason and keeps the entry; a reason is audited", async () => {
    const { removeDncAction } = await import("@/app/actions/dnc");
    await actions.addDncManual(sess("admin"), "(818) 555-0177");
    const [d] = await db.select().from(schema.dnc);
    await as("admin");
    for (const reason of [undefined, "", "   ", "ab"]) expect(await removeDncAction(fd(reason === undefined ? { id: d.id } : { id: d.id, reason }))).toMatchObject({ ok: false, error: expect.stringMatching(/reason/) });
    expect(await db.select().from(schema.dnc)).toHaveLength(1);
    await as("operator");
    expect(await removeDncAction(fd({ id: d.id, reason: "homeowner asked again" }))).toMatchObject({ ok: false, error: expect.stringMatching(/role/) });
    expect(await db.select().from(schema.dnc)).toHaveLength(1);
    await as("admin");
    expect(await removeDncAction(fd({ id: d.id, reason: "Homeowner called back and asked for Tal" }))).toMatchObject({ ok: true });
    expect(await db.select().from(schema.dnc)).toHaveLength(0);
    const log = await auditView(sess("admin"), { category: "dnc" });
    const rm = log.find((l) => l.action === "dnc.remove")!;
    expect(rm.note).toBe("Reason: Homeowner called back and asked for Tal");
    expect(rm.entity).not.toMatch(/8185550177/);
  });
});

describe("DNC read model", () => {
  it("masks numbers, names who added it, filters by reason and search, exports masked CSV", async () => {
    const l = await mkLead({ ownerNames: "Rosa Herrera", phoneE164: "+18185552087" });
    const c = await mkCall(l, { status: "ended" });
    await db.insert(schema.dnc).values([
      { phoneE164: "+18185552087", leadId: l.id, reason: "agent_request", callId: c.id, createdBy: "agent" },
      { phoneE164: "+18185559134", reason: "manual", createdBy: "operator" },
    ]);
    const v = await dncView(sess("viewer"));
    expect(v.total).toBe(2); expect(v.byReason.agent_request).toBe(1);
    const rosa = v.rows.find((r) => r.homeowner === "Rosa Herrera")!;
    expect(rosa).toMatchObject({ phone: "(818) ···-2087", reasonLabel: "Asked on call", addedBy: { name: "Reconnect", system: true }, callHref: `/calls/${c.id}` });
    expect((await dncView(sess("viewer"), { reason: "manual" })).rows.map((r) => r.addedBy.name)).toEqual(["operator"]);
    expect((await dncView(sess("viewer"), { q: "9134" })).rows).toHaveLength(1);
    expect((await dncView(sess("viewer"), { q: "rosa" })).rows).toHaveLength(1);
    const csv = await dncCsv(sess("viewer"));
    expect(csv).toContain("(818) ···-2087"); expect(csv).not.toMatch(/5552087|5559134/);
    expect(JSON.stringify(v)).not.toMatch(/5552087|5559134/);
  });
  it("dncAddedBy maps actors", () => {
    expect(dncAddedBy(null)).toEqual({ name: "System", system: true });
    expect(dncAddedBy("agent").name).toBe("Reconnect");
    expect(dncAddedBy("admin")).toEqual({ name: "admin", system: false });
  });
});

describe("Settings read models", () => {
  const base: ReadyInput = { callable: 3, callableWithConsent: 3, nationalDncChecked: true, callbackNumber: true, infoLink: true, bookingLink: true, activeVersions: [{ variant: "A", version: "v1" }, { variant: "B", version: "v1" }], tenDlcApproved: true, outboundEnvLive: true };
  it("readyChecklist passes only when every input is done", () => {
    expect(readyChecklist(base).every((r) => r.ok)).toBe(true);
    const r = readyChecklist({ ...base, callableWithConsent: 2, activeVersions: [{ variant: "A", version: "v1" }], bookingLink: false, nationalDncChecked: false });
    expect(r.filter((x) => !x.ok).map((x) => x.key)).toEqual(["consent", "dnc", "links", "agent"]);
    expect(r.find((x) => x.key === "consent")!.detail).toBe("2 of 3 have a source and date");
    expect(r.find((x) => x.key === "agent")!.detail).toMatch(/script B/);
  });
  it("settingsExtras: users for admin only, last script-test result, dialer save, minutes", async () => {
    await actions.updateDialerSettings(sess("admin"), { maxConcurrent: 2 });
    await db.insert(schema.user).values({ username: "tal", passwordHash: "x", role: "viewer" });
    const seed = await mkLead({ ownerNames: "Seed warm", sourceFile: "seed" });
    await mkCall(seed, { source: "seed", isSeeded: true, status: "ended", outcome: "booked" });
    const a = await settingsExtras(sess("admin"), NOW);
    expect(a.users).toEqual([{ username: "tal", role: "viewer" }]);
    expect(a.scriptTests.warm).toMatchObject({ outcome: "booked" }); expect(a.scriptTests.busy).toBeNull();
    expect(a.dialerSaved?.actor).toBe("admin");
    expect(a.ready.find((r) => r.key === "env")!.ok).toBe(false);
    expect((await settingsExtras(sess("operator"), NOW)).users).toBeNull();
  });
});

describe("Health, audit, QA, account read models", () => {
  it("fillBuckets and nextRunIn", () => {
    expect(fillBuckets([{ bucket: 0, n: 2 }, { bucket: 2, n: 1 }, { bucket: 9, n: 5 }], 4)).toEqual([0, 1, 0, 2]);
    const now = new Date("2026-01-01T00:10:30Z");
    expect(nextRunIn(new Date("2026-01-01T00:10:00Z"), 1, now)).toBe(30);
    expect(nextRunIn(null, 1, now)).toBeNull();
  });
  it("healthExtras buckets webhooks, cron runs and errors; viewer is refused", async () => {
    const now = new Date();
    await db.insert(schema.webhookEvent).values([{ provider: "elevenlabs", eventKey: "a", receivedAt: new Date(now.getTime() - 10 * 60_000) }, { provider: "elevenlabs", eventKey: "b", receivedAt: new Date(now.getTime() - 5 * 3600_000) }]);
    await db.insert(schema.cronRun).values([{ name: "dispatch", ok: true, startedAt: new Date(now.getTime() - 120_000) }, { name: "dispatch", ok: false, startedAt: new Date(now.getTime() - 60_000) }]);
    const l = await mkLead(); await mkCall(l, { status: "ended", outcome: "failed", createdAt: new Date(now.getTime() - 30 * 60_000) });
    const h = await healthExtras(sess("operator"), now);
    expect(h.heartbeat.elevenlabs.filter((n) => n > 0)).toHaveLength(2); expect(h.heartbeat.elevenlabs.at(-1)).toBe(1);
    expect(h.cron.find((c) => c.name === "dispatch")!.last10).toEqual([true, false]);
    expect(h.hours.failed.at(-1)).toBe(1);
    await expect(healthExtras(sess("viewer"))).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("auditView filters by category, is admin only, CSV is masked", async () => {
    await actions.setTestNumbers(sess("admin"), ["(202) 555-0199"]);
    await actions.createCampaign(sess("admin"), { name: "Nov push" });
    expect((await auditView(sess("admin"), { category: "campaigns" })).every((r) => r.action.startsWith("campaign."))).toBe(true);
    expect((await auditView(sess("admin"), { category: "settings" })).length).toBeGreaterThan(0);
    await expect(auditView(sess("operator"))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await auditCsv(sess("admin"))).not.toMatch(/2025550199/);
  });
  it("qaExtras gives a 7-day trend and names", async () => {
    const l = await mkLead({ ownerNames: "Grant Whitcomb" });
    const pass = { pass: true, evidence: "" };
    const c = await mkCall(l, { status: "ended", createdAt: new Date(), qaChecks: { max_two_pushes: { pass: false, evidence: "asked again" }, no_rates_quoted: pass, identified_as_ai: pass, banned_words_absent: pass } });
    const q = await qaExtras(sess("operator"), [c.id]);
    expect(q.trend).toHaveLength(7); expect(q.trend.at(-1)).toMatchObject({ graded: 1, rate: 0 });
    expect(q.names[c.id]).toBe("Grant Whitcomb");
  });
  it("accountView returns only the caller's own password change", async () => {
    await db.insert(schema.auditLog).values([{ actor: "operator", action: "user.password_change", entity: "user:operator" }, { actor: "admin", action: "user.password_change", entity: "user:admin", at: new Date(0) }]);
    expect((await accountView(sess("operator"))).passwordChangedAt).not.toBeNull();
    expect((await accountView(sess("viewer"))).passwordChangedAt).toBeNull();
    const [row] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entity, "user:admin"));
    expect((await accountView(sess("admin"))).passwordChangedAt).toBe(row.at.toISOString());
  });
  it("password rules and strength", () => {
    expect(passwordRules("old-password-1", "old-password-1", "x", "admin").map((r) => r.ok)).toEqual([true, false, true, false]);
    expect(passwordRules("a", "admin", "admin", "Admin").find((r) => r.key === "not_username")!.ok).toBe(false);
    expect(passwordRules("a", "brand-new-password", "brand-new-password", "admin").every((r) => r.ok)).toBe(true);
    expect(passwordStrength("")).toBe(0); expect(passwordStrength("short")).toBe(0);
    expect(passwordStrength("aaaaaaaaaaaaaaaaaaaa")).toBe(1);
    expect(passwordStrength("Correct-Horse-Battery-9")).toBe(4);
  });
});
