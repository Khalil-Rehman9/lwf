/** Input limits, permission order, wording and read-model fixes found in QA. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { issueToken } from "@/lib/auth";
import * as actions from "@/lib/actions-core";
import { addAvailabilityRule } from "@/lib/availability";
import { listLeads, floorSnapshot, listCalls } from "@/lib/queries";
import { leadsTable } from "@/lib/read-leads";
import { campaignCards, campaignDetailView } from "@/lib/read-campaigns";
import { auditView } from "@/lib/read-monitor";
import { setSetting } from "@/lib/settings";
import { bytesResponse } from "@/lib/route-utils";
import { callPlacedText, compareScripts } from "@/components/format";
import { callNow } from "@/lib/dispatcher";
import { countRows, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (jar.value && n === "alex_session" ? { value: jar.value } : undefined), set: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); jar.value = undefined; });
afterEach(() => { vi.useRealTimers(); });
const as = async (role: "admin" | "operator" | "viewer") => { jar.value = await issueToken(sess(role)); };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const admin = sess("admin"); const op = sess("operator");
const msg = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof Error ? e.message : String(e)));

describe("Settings: links are web addresses only, errors are readable, test numbers cannot be emptied", () => {
  it.each(["javascript:alert(1)", "ftp://files.example/x", "data:text/html,hi", "not a url", "//evil.example"])("link %s is refused and nothing is saved", async (bad) => {
    for (const k of ["infoLink", "bookingLink"] as const) {
      const m = await msg(actions.updateDialerSettings(admin, { [k]: bad }));
      expect(m, `${k} ${bad}`).toMatch(/web address starting with http/); expect(m).not.toMatch(/ZodError|\[|"code"/);
    }
    const [row] = await db.select().from(schema.setting).where(eq(schema.setting.key, "infoLink")); expect(row?.value).toBe("https://lwf.example/info");
  });
  it("https and http links and an empty link are accepted", async () => {
    await actions.updateDialerSettings(admin, { infoLink: "http://lwf.example/a", bookingLink: "" });
    const [row] = await db.select().from(schema.setting).where(eq(schema.setting.key, "bookingLink")); expect(row.value).toBe("");
  });
  it.each([[{ maxConcurrent: 0 }, "Max concurrent calls must be at least 1."], [{ maxConcurrent: 99 }, "Max concurrent calls must be at most 50."], [{ maxConcurrent: Number.NaN }, "Max concurrent calls must be a number."], [{ minutesCapMonth: 1.5 }, "Monthly minutes cap must be a whole number."]])("%j reads as a sentence", async (patch, text) => {
    expect(await msg(actions.updateDialerSettings(admin, patch))).toBe(text);
  });
  it("the Settings form shows the sentence, not a validation dump", async () => {
    const { dialerAction } = await import("@/app/actions/settings"); await as("admin");
    expect(await dialerAction(fd({ maxConcurrent: "abc", infoLink: "javascript:alert(1)" }))).toMatchObject({ ok: false, error: "Max concurrent calls must be a number." });
    expect(await dialerAction(fd({ infoLink: "ftp://x.example" }))).toMatchObject({ ok: false, error: expect.stringMatching(/Info link must be a web address/) });
  });
  it("an empty team test number list is refused (the list stays); a valid list still saves", async () => {
    expect(await msg(actions.setTestNumbers(admin, []))).toMatch(/at least one team test number/);
    expect((await db.select().from(schema.setting).where(eq(schema.setting.key, "testNumbers")))[0].value).toHaveLength(2);
    expect(await actions.setTestNumbers(admin, ["(202) 555-0199"])).toEqual({ count: 1 });
  });
});

describe("security headers", () => {
  it("every route is not framable, not sniffed, and sends a short referrer; no script-blocking CSP", async () => {
    const cfg = (await import(/* @vite-ignore */ ["..", "next.config.mjs"].join("/"))).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
    const [rule] = await cfg.headers(); const h = Object.fromEntries(rule.headers.map((x) => [x.key, x.value]));
    expect(rule.source).toBe("/:path*");
    expect(h).toMatchObject({ "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Robots-Tag": "noindex, nofollow" });
    expect(h["Content-Security-Policy"], "only frame-ancestors, so inline scripts keep working").not.toMatch(/script-src|default-src/);
  });
});

describe("controls match the role and the booking state", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  it("Demo seeds Run is disabled with a reason without call_now; DNC Remove is disabled as Admin only", () => {
    expect(src("src/app/(app)/settings/page.tsx")).toMatch(/submit="Run"[^\n]*disabledReason=\{can\(s\.role, "call_now"\)/);
    expect(src("src/components/rc/action.tsx")).toMatch(/disabled=\{pending \|\| !!disabledReason\} title=\{disabledReason\}/);
    expect(src("src/app/(app)/dnc/page.tsx")).toMatch(/disabled=\{!del\} disabledReason="Admin only"/);
  });
  it("a cancelled or closed booking has no Move button, and the note is shown as text for every role", () => {
    expect(src("src/components/calendar/booking-actions.tsx")).toMatch(/\{active && <button[^\n]*aria-expanded=\{moving\}/);
    expect(src("src/components/calendar/drawers.tsx")).toMatch(/\{b\.notes && <InfoBox>[^\n]*Note/);
  });
});

describe("availability rules are validated before the database sees them", () => {
  it.each([
    [{ weekday: 9, start: "10:00", end: "12:00" }, /weekday/i], [{ weekday: -1, start: "10:00", end: "12:00" }, /weekday/i], [{ weekday: 2, start: "10:00", end: "25:00" }, /End time must be 00:00 to 24:00/], [{ date: "2026-13-45", start: "10:00", end: "12:00" }, /^Invalid date$/],
    [{ weekday: 2, start: "09:75", end: "12:00" }, /Start time must be 00:00 to 23:59/], [{ weekday: 2, start: "12:00", end: "10:00" }, /From must be before To/], [{ date: "", start: "10:00", end: "12:00" }, /Pick a weekday or a date|Invalid date/], [{ date: "2026-02-31", start: "10:00", end: "12:00" }, /Invalid date/],
    [{ date: "tomorrow", start: "10:00", end: "12:00" }, /Invalid date/], [{ weekday: 2, date: "2026-12-10", start: "10:00", end: "12:00" }, /Pick a weekday or a date/],
  ] as const)("%j", async (r, re) => {
    const m = await msg(addAvailabilityRule(op, { ...r, type: "blocked" } as never));
    expect(m).toMatch(re); expect(m).not.toMatch(/Failed query|insert into/i);
    expect(await countRows("availability")).toBe(5);
  });
  it("the Add rule form returns the readable message, and a DB failure text never reaches the screen", async () => {
    const { addRuleAction } = await import("@/app/actions/calendar"); await as("operator");
    expect(await addRuleAction(fd({ kind: "date", date: "", start: "10:00", end: "11:00", type: "blocked" }))).toMatchObject({ ok: false, error: expect.not.stringMatching(/Failed query|insert into/i) });
    expect(await addRuleAction(fd({ kind: "date", date: "2026-12-30", start: "10:00", end: "11:00", type: "blocked" }))).toMatchObject({ ok: true });
  });
});

describe("permission is checked before the record is looked up", () => {
  it("a viewer gets the same answer for a missing lead and a real one; an operator learns a lead is missing", async () => {
    const { dncLeadAction } = await import("@/app/actions/leads"); const lead = await mkLead();
    await as("viewer");
    const missing = await dncLeadAction(fd({ leadId: "00000000-0000-0000-0000-000000000000" })); const real = await dncLeadAction(fd({ leadId: lead.id }));
    expect(missing).toEqual(real); expect(missing).toMatchObject({ ok: false, error: "Your role does not allow that action." }); expect(await countRows("dnc")).toBe(0);
    await as("operator");
    expect(await dncLeadAction(fd({ leadId: "00000000-0000-0000-0000-000000000000" }))).toMatchObject({ ok: false, error: "lead not found" });
  });
  it("DNC messages: first add, repeat add and a bad number each say the right thing", async () => {
    const { addDncAction } = await import("@/app/actions/dnc"); const { dncLeadAction } = await import("@/app/actions/leads"); await as("operator");
    expect(await addDncAction(fd({ phone: "(818) 555-0177" }))).toMatchObject({ ok: true, message: "Added to Do not call." });
    expect(await addDncAction(fd({ phone: "818-555-0177" }))).toMatchObject({ ok: true, message: "That number is already on the Do not call list." });
    expect(await addDncAction(fd({ phone: "12345" }))).toMatchObject({ ok: false, error: "Enter a valid US phone number, like (818) 555-0123." });
    const lead = await mkLead(); expect(await dncLeadAction(fd({ leadId: lead.id }))).toMatchObject({ ok: true, message: "Added to Do not call." });
    expect(await dncLeadAction(fd({ leadId: lead.id }))).toMatchObject({ ok: true, message: "Already on the Do not call list." });
  });
  it("an unknown campaign action is refused instead of reporting success", async () => {
    const { campaignStatusAction } = await import("@/app/actions/campaigns"); await as("operator");
    const c = await actions.createCampaign(op, { name: "x", start: true });
    expect(await campaignStatusAction(fd({ id: c.id, op: "explode" }))).toMatchObject({ ok: false, error: "Unknown campaign action." });
    expect(await campaignStatusAction(fd({ id: c.id, op: "pause" }))).toMatchObject({ ok: true });
  });
});

describe("Call now twice in one minute", () => {
  it("returns the call already placed and the screen says so", async () => {
    await mkLead({ ownerNames: "Twice" }); const [l] = await db.select().from(schema.lead);
    const a = await callNow(op, l.id, "A", undefined, NOW); const b = await callNow(op, l.id, "A", undefined, new Date(NOW.getTime() + 20_000));
    expect(a).toMatchObject({ ok: true }); expect(b).toMatchObject({ ok: true, existing: true }); expect(await countRows("call")).toBe(1);
    expect(callPlacedText(false)).toBe("Call placed."); expect(callPlacedText((b as { existing?: boolean }).existing)).toMatch(/Already called in this minute/);
  });
});

describe("Leads search and paging", () => {
  it("% and _ are plain characters; ZIP, name and address all match", async () => {
    await mkLead({ ownerNames: "Plain Name", zip: "91302", address: "1 Oak St" }); await mkLead({ ownerNames: "100% Real", zip: "91316", address: "2 Elm St" }); await mkLead({ ownerNames: "Snake_Case", zip: "90210", address: "3 Pine St" });
    const names = async (q: string) => (await listLeads(op, { search: q })).rows.map((r) => r.ownerNames).sort();
    expect(await names("%")).toEqual(["100% Real"]); expect(await names("_")).toEqual(["Snake_Case"]); expect(await names("100%")).toEqual(["100% Real"]); expect(await names("%%")).toEqual([]);
    expect(await names("91302")).toEqual(["Plain Name"]); expect(await names("913")).toEqual(["100% Real", "Plain Name"]); expect(await names("plain")).toEqual(["Plain Name"]); expect(await names("3 pine")).toEqual(["Snake_Case"]);
    expect((await leadsTable(op, { search: "90210" })).rows.map((r) => r.ownerNames)).toEqual(["Snake_Case"]);
  });
  it("a page past the end shows the last page (Leads and Calls), never 'page 99 of 4'", async () => {
    for (let i = 0; i < 7; i++) await mkLead();
    const t = await leadsTable(op, { page: 99, pageSize: 2 }); expect(t.page).toBe(4); expect(t.rows).toHaveLength(1); expect(t.total).toBe(7);
    expect((await leadsTable(op, { page: 0, pageSize: 2 })).page).toBe(1); expect((await leadsTable(op, { page: 99, pageSize: 2, search: "nobody" })).page).toBe(1);
    const leads = await db.select().from(schema.lead); for (const l of leads.slice(0, 3)) await mkCall(l, { status: "ended", outcome: "declined" });
    const c = await listCalls(op, { page: 50, pageSize: 2 }); expect(c.page).toBe(2); expect(c.rows).toHaveLength(1);
  });
});

describe("Floor call backs, Campaigns status and the audit log", () => {
  it("a suppressed lead is not listed under Call backs", async () => {
    const ok = await mkLead({ status: "callback", nextCallAt: new Date(NOW.getTime() + 3600_000) }); await mkLead({ status: "callback", suppressed: true, nextCallAt: new Date(NOW.getTime() + 3600_000) });
    expect((await floorSnapshot(op, NOW)).callbacks.map((c) => c.leadId)).toEqual([ok.id]);
  });
  it("a running campaign shows Paused while the dialer is paused on the Floor", async () => {
    await mkLead(); await actions.createCampaign(op, { name: "Running", start: true });
    expect((await campaignCards(op)).cards[0].display).toBe("running");
    await setSetting("t", "dialerPaused", true); expect((await campaignCards(op)).cards[0].display).toBe("paused_dialer_off");
  });
  it("a campaign started while the dialer is off (env flag) reads Paused in the cards and the detail, with the banner flag set", async () => {
    const prev = process.env.DIALER_ENABLED; process.env.DIALER_ENABLED = "false";
    try {
      await mkLead(); const k = await actions.createCampaign(op, { name: "Off", start: true });
      const cards = await campaignCards(op); expect(cards.dialerEnabled).toBe(false); expect(cards.cards[0].display).toBe("paused_dialer_off");
      expect((await campaignDetailView(op, k.id))!.display).toBe("paused_dialer_off");
    } finally { process.env.DIALER_ENABLED = prev; }
  });
  it("audit filter has Leads, Users and Agent groups that match their actions; flag changes and number reveals read in plain words without a number", async () => {
    const lead = await mkLead(); await actions.updateLeadFlags(op, lead.id, { suppressed: true }); await actions.showNumber(op, lead.id);
    await db.insert(schema.auditLog).values([{ actor: "admin", action: "user.password_change", entity: "user:admin" }, { actor: "agents:sync", action: "agent_version.activate", entity: "agent:A" }, { actor: "operator", action: "leads.import", entity: "import_batch:1" }]);
    const names = async (category: string) => (await auditView(admin, { category })).map((r) => r.action).sort();
    expect(await names("leads")).toEqual(["lead.flags", "lead.show_number", "leads.import"]); expect(await names("users")).toEqual(["user.password_change"]); expect(await names("agent")).toEqual(["agent_version.activate"]);
    const rows = await auditView(admin, { category: "leads" });
    expect(rows.find((r) => r.action === "lead.flags")?.note).toBe("Suppressed off → on"); expect(rows.find((r) => r.action === "lead.show_number")?.note).toBe("Full number revealed");
    expect(JSON.stringify(rows)).not.toContain(lead.phoneE164.slice(2));
  });
});

describe("recording ranges", () => {
  const bytes = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
  const hdr = (r: Response, k: string) => r.headers.get(k);
  it("no Range header: full body and Accept-Ranges", async () => {
    const r = bytesResponse(bytes, "audio/mpeg", null); expect(r.status).toBe(200); expect(hdr(r, "accept-ranges")).toBe("bytes"); expect(hdr(r, "content-length")).toBe("100"); expect((await r.arrayBuffer()).byteLength).toBe(100);
  });
  it.each([["bytes=0-9", 0, 9], ["bytes=90-", 90, 99], ["bytes=-10", 90, 99], ["bytes=50-5000", 50, 99]])("%s is a 206 with the right slice", async (range, a, b) => {
    const r = bytesResponse(bytes, "audio/mpeg", range); expect(r.status).toBe(206); expect(hdr(r, "content-range")).toBe(`bytes ${a}-${b}/100`);
    const got = new Uint8Array(await r.arrayBuffer()); expect([got[0], got.length]).toEqual([a, b - a + 1]);
  });
  it.each(["bytes=100-", "bytes=200-300", "bytes=-0", "bytes=9-3"])("%s is a 416 that names the size", (range) => { const r = bytesResponse(bytes, "audio/mpeg", range); expect(r.status).toBe(416); expect(hdr(r, "content-range")).toBe("bytes */100"); });
  it.each(["bytes=0-1,4-5", "items=0-5", "bytes=-", "garbage"])("%s is ignored and the whole body returned", (range) => { expect(bytesResponse(bytes, "audio/mpeg", range).status).toBe(200); });
});

describe("script comparison uses the raw booked rate", () => {
  it("rounded percentages cannot change the answer", () => {
    // 1/3 = 33.3% and 1/4 = 25%: rounded 33 vs 25 would say 32% more, the real figure is 33%
    expect(compareScripts([{ variant: "A", calls: 3, booked: 1 }, { variant: "B", calls: 4, booked: 1 }])).toBe("A books 33% more · 3 vs 4 calls");
    expect(compareScripts([{ variant: "A", calls: 200, booked: 1 }, { variant: "B", calls: 199, booked: 1 }])).toBe("B books 1% more · 200 vs 199 calls");
    expect(compareScripts([{ variant: "A", calls: 10, booked: 4 }, { variant: "B", calls: 10, booked: 1 }])).toBe("A books 4× more · 10 vs 10 calls");
    expect(compareScripts([{ variant: "A", calls: 10, booked: 2 }, { variant: "B", calls: 20, booked: 4 }])).toBe("About the same · 10 vs 20 calls");
    expect(compareScripts([{ variant: "A", calls: 10, booked: 2 }, { variant: "B", calls: 10, booked: 0 }])).toBe("A booked, B did not · 10 vs 10 calls");
    expect(compareScripts([{ variant: "A", calls: 0, booked: 0 }, { variant: "B", calls: 0, booked: 0 }])).toBe("No calls in this range");
    expect(compareScripts([{ variant: "A", calls: 0, booked: 0 }, { variant: "B", calls: 5, booked: 1 }])).toBe("0 vs 5 calls");
  });
});

