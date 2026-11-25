import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, schema } from "@/db";
import { can, ForbiddenError, UnauthorizedError, MATRIX, PERMISSIONS, type Permission, type Role } from "@/lib/rbac";
import { hashPassword, issueToken, login, readToken, requirePerm } from "@/lib/auth";
import * as actions from "@/lib/actions-core";
import { healthView, qaDashboard, auditLogView, settingsView } from "@/lib/queries";
import { isPublic } from "@/middleware";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { loginBlocked, loginFailed } from "@/lib/rate-limit";
import { mkLead, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (jar.value && n === "alex_session" ? { value: jar.value } : undefined) }) }));

const ROLES: Role[] = ["admin", "operator", "viewer"];
/** Independent copy of spec section 3 (plus the phase 2 read models). If a permission is added, this table must be updated. */
const SPEC: Record<Permission, Role[]> = {
  view: ["admin", "operator", "viewer"], recordings: ["admin", "operator", "viewer"], booking_manage: ["admin", "operator", "viewer"],
  leads_manage: ["admin", "operator"], call_now: ["admin", "operator"], campaign_manage: ["admin", "operator"], dnc_add: ["admin", "operator"],
  dnc_delete: ["admin"], kill_switch_on: ["admin", "operator"], kill_switch_off: ["admin"], mode_live: ["admin"], sms_toggle: ["admin"],
  dialer_links: ["admin"], test_numbers: ["admin"], agent_versions: ["admin"], show_numbers: ["admin", "operator"], booking_call_number: ["admin", "operator", "viewer"], audit_view: ["admin"],
  health_view: ["admin", "operator"], qa_view: ["admin", "operator"], calls_manage: ["admin", "operator"],
};

beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics({ killSwitch: true }); jar.value = undefined; });

describe("RBAC matrix (spec section 3)", () => {
  it("the table covers every permission", () => { expect(Object.keys(SPEC).sort()).toEqual([...PERMISSIONS].sort()); expect(Object.keys(MATRIX).sort()).toEqual([...PERMISSIONS].sort()); });
  const cells = PERMISSIONS.flatMap((p) => ROLES.map((r) => [p, r, SPEC[p].includes(r)] as const));
  it.each(cells)("%s / %s -> %s", (perm, role, expected) => { expect(can(role, perm)).toBe(expected); });
  it("unknown or missing role is denied", () => { for (const p of PERMISSIONS) { expect(can(undefined, p)).toBe(false); expect(can("root" as Role, p)).toBe(false); } });
});

describe("server-side enforcement in every mutation", () => {
  const forbidden = (fn: () => Promise<unknown>) => expect(fn()).rejects.toBeInstanceOf(ForbiddenError);
  const csv = Buffer.from("Name,Phone,Address,City,Zip\nA B,(818) 555-0101,1 A St,Calabasas,91302\n");

  it("viewer is blocked from every operator or admin action", async () => {
    const v = sess("viewer"); const l = await mkLead();
    await forbidden(() => actions.previewImport(v, csv, "x.csv"));
    await forbidden(() => actions.commitImport(v, csv, "x.csv"));
    await forbidden(() => actions.updateLeadFlags(v, l.id, { suppressed: true }));
    await forbidden(() => actions.callNow(v, l.id, "A"));
    await forbidden(() => actions.callMe(v, "T", "(818) 555-0100", "A"));
    await forbidden(() => actions.startSeed(v, "warm"));
    await forbidden(() => actions.createCampaign(v, { name: "x" }));
    await forbidden(() => actions.pauseCampaign(v, "x")); await forbidden(() => actions.resumeCampaign(v, "x")); await forbidden(() => actions.stopCampaign(v, "x"));
    await forbidden(() => actions.duplicateCampaign(v, "x")); await forbidden(() => actions.eligiblePreview(v, {}));
    await forbidden(() => actions.addDncManual(v, "(818) 555-0123"));
    await forbidden(() => actions.removeDnc(v, "x", "reason here"));
    await forbidden(() => actions.setKillSwitch(v, true)); await forbidden(() => actions.setKillSwitch(v, false));
    await forbidden(() => actions.setMode(v, "test")); await forbidden(() => actions.setSmsEnabled(v, false)); await forbidden(() => actions.setTenDlcApproved(v, true));
    await forbidden(() => actions.updateDialerSettings(v, { maxConcurrent: 2 })); await forbidden(() => actions.setTestNumbers(v, ["(202) 555-0101"]));
    await forbidden(() => actions.showNumber(v, l.id));
    await forbidden(() => actions.reingest(v, "x")); await forbidden(() => actions.refetchRecordingAction(v, "x"));
    await forbidden(() => healthView(v)); await forbidden(() => qaDashboard(v)); await forbidden(() => auditLogView(v));
  });

  it("operator cannot delete DNC, turn the kill switch off, switch mode, toggle SMS, edit dialer, test numbers or view audit", async () => {
    const o = sess("operator");
    await forbidden(() => actions.removeDnc(o, "x", "reason here")); await forbidden(() => actions.setKillSwitch(o, false));
    await forbidden(() => actions.setMode(o, "live")); await forbidden(() => actions.setSmsEnabled(o, true)); await forbidden(() => actions.setTenDlcApproved(o, true));
    await forbidden(() => actions.updateDialerSettings(o, { maxConcurrent: 2 })); await forbidden(() => actions.setTestNumbers(o, ["(202) 555-0101"]));
    await forbidden(() => auditLogView(o));
  });

  it("operator can turn the kill switch ON, add DNC, upload leads, create campaigns; viewer can manage bookings", async () => {
    const o = sess("operator");
    expect((await actions.setKillSwitch(o, true)).killSwitch).toBe(true);
    expect((await actions.addDncManual(o, "(818) 555-0123")).created).toBe(true);
    expect((await actions.commitImport(o, csv, "x.csv")).report.added).toBe(1);
    expect((await actions.createCampaign(o, { name: "ok" })).name).toBe("ok");
    expect((await healthView(o)).webhooks).toHaveLength(4);
    const v = sess("viewer");
    expect(await actions.confirmBooking(v, "00000000-0000-0000-0000-000000000000")).toEqual({ ok: false, error: "not_found" });
    expect(await actions.removeDnc(sess("admin"), "00000000-0000-0000-0000-000000000000", "cleanup test")).toEqual({ removed: false });
  });

  it("admin turns the kill switch off, and DNC removal needs a reason and is audited", async () => {
    const a = sess("admin");
    expect((await actions.setKillSwitch(a, false)).killSwitch).toBe(false);
    expect((await actions.setKillSwitch(a, false)).changed).toBe(false); // idempotent
    await actions.addDncManual(a, "(818) 555-0124");
    const [d] = await db.select().from(schema.dnc);
    await expect(actions.removeDnc(a, d.id, " ")).rejects.toThrow(/reason/);
    expect((await actions.removeDnc(a, d.id, "caller asked to be re-added")).removed).toBe(true);
    const log = await auditLogView(a, { action: "dnc.remove" });
    expect(log).toHaveLength(1); expect(JSON.stringify(log)).not.toMatch(/8185550124/);
  });

  it("mode: live needs the env layer too, and SMS needs readiness", async () => {
    const a = sess("admin");
    await expect(actions.setMode(a, "live", "LIVE")).rejects.toThrow(/OUTBOUND_MODE/);
    await expect(actions.setSmsEnabled(a, true)).rejects.toThrow(/readiness/);
    await actions.setTenDlcApproved(a, true);
    await actions.updateDialerSettings(a, { infoLink: "https://lwf.example/info", bookingLink: "https://lwf.example/book" });
    expect((await actions.setSmsEnabled(a, true)).smsEnabled).toBe(true);
    expect((await settingsView(sess("viewer"))).settings.testNumbers).toEqual([]); // viewers never see team numbers
  });

  it("guard rejects a missing session", () => { expect(() => actions.guard(null, "view")).toThrow(ForbiddenError); });
});

describe("session cookie and requirePerm", () => {
  it("anonymous -> Unauthorized, wrong role -> Forbidden, right role -> session", async () => {
    await expect(requirePerm("view")).rejects.toBeInstanceOf(UnauthorizedError);
    jar.value = await issueToken(sess("viewer"));
    await expect(requirePerm("call_now")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await requirePerm("view")).role).toBe("viewer");
    jar.value = await issueToken(sess("admin"));
    expect((await requirePerm("dnc_delete")).role).toBe("admin");
  });
  it("a tampered or garbage token is rejected", async () => {
    const t = await issueToken(sess("viewer"));
    expect(await readToken(t.slice(0, -3) + "abc")).toBeNull(); expect(await readToken("garbage")).toBeNull(); expect(await readToken(undefined)).toBeNull();
    jar.value = t.slice(0, -3) + "abc"; await expect(requirePerm("view")).rejects.toBeInstanceOf(UnauthorizedError);
  });
  it("the health route enforces its permission", async () => {
    expect((await healthRoute()).status).toBe(401);
    jar.value = await issueToken(sess("viewer")); expect((await healthRoute()).status).toBe(403);
    jar.value = await issueToken(sess("operator")); const r = await healthRoute(); expect(r.status).toBe(200); expect(await r.json()).toHaveProperty("cron");
  });
  it("middleware public list covers only webhooks, cron, agent tools and login", () => {
    for (const p of ["/login", "/api/webhooks/twilio-voice", "/api/cron/dispatch", "/api/agent-tools/book_appointment", "/api/auth/login"]) expect(isPublic(p)).toBe(true);
    for (const p of ["/", "/calls", "/api/floor", "/api/leads/import", "/api/health", "/api/calls/1/recording", "/api/auth/me", "/login-evil", "/api/cronx"]) expect(isPublic(p)).toBe(false);
  });
});

describe("login and DB-backed rate limit", () => {
  const req = (username: string, password: string, ip = "9.9.9.9") => new Request("http://x/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ username, password }) });
  beforeEach(async () => { await db.insert(schema.user).values({ username: "tal", passwordHash: await hashPassword("correct horse"), role: "viewer" }); });

  it("accepts the right password with an httpOnly lax cookie, rejects the wrong one", async () => {
    expect(await login("tal", "nope")).toBeNull(); expect(await login("ghost", "nope")).toBeNull();
    expect((await login("TAL", "correct horse"))?.role).toBe("viewer");
    const ok = await loginRoute(req("tal", "correct horse")); expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie") ?? ""; expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Lax/);
    expect((await loginRoute(req("tal", "bad"))).status).toBe(401);
  });
  it("'Keep me signed in' sets a 12 h cookie by default; unticked gives a browser-session cookie", async () => {
    expect((await loginRoute(req("tal", "correct horse"))).headers.get("set-cookie")).toMatch(/Max-Age=43200/);
    const r = new Request("http://x/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.8" }, body: JSON.stringify({ username: "tal", password: "correct horse", remember: false }) });
    const res = await loginRoute(r); expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? ""; expect(cookie).toMatch(/HttpOnly/); expect(cookie).not.toMatch(/Max-Age/);
  });
  it("locks the user after 5 failures even with the right password, and survives a new 'instance' (state is in the DB)", async () => {
    for (let i = 0; i < 5; i++) expect((await loginRoute(req("tal", "bad", `1.1.1.${i}`))).status).toBe(401);
    expect((await loginRoute(req("tal", "correct horse", "2.2.2.2"))).status).toBe(429);
    expect(await loginBlocked("3.3.3.3", "TAL")).toBe(true);
    expect(await loginBlocked("3.3.3.3", "someone-else")).toBe(false);
  });
  it("blocks an IP after 20 failures across usernames and expires after the window", async () => {
    const t0 = new Date("2026-12-08T19:00:00Z");
    for (let i = 0; i < 20; i++) await loginFailed("4.4.4.4", `user${i}`, t0);
    expect(await loginBlocked("4.4.4.4", "fresh", new Date(t0.getTime() + 60_000))).toBe(true);
    expect(await loginBlocked("4.4.4.4", "fresh", new Date(t0.getTime() + 16 * 60_000))).toBe(false);
  });
  it("a successful login clears the user's failures", async () => {
    for (let i = 0; i < 3; i++) await loginRoute(req("tal", "bad", "5.5.5.5"));
    expect((await loginRoute(req("tal", "correct horse", "5.5.5.5"))).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await loginRoute(req("tal", "bad", "6.6.6.6"))).status).toBe(401);
  });
});
