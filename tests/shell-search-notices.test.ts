import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { buildNotices, type NoticeInput } from "@/lib/notifications";
import { matchPages, mergeHits, parseQuery, quickSearch, type SearchHit } from "@/lib/quick-search";
import { detailTarget, isMissingDetail } from "@/lib/missing-page";
import { shellView } from "@/lib/queries";
import { cachedShell, clearShellCache, SHELL_TTL_MS } from "@/lib/shell-cache";
import { db, schema } from "@/db";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const idle: NoticeInput = { killSwitch: false, smsHeld: 0, callbacksDue: 0, health: { alerts: [], errors24h: { callsFailed: 0, callsTimedOut: 0, smsFailed: 0 } } };

describe("notification list", () => {
  it("is empty when nothing needs attention", () => expect(buildNotices(idle)).toEqual([]));
  it("lists every kind with a link and puts danger first", () => {
    const n = buildNotices({ killSwitch: true, smsHeld: 3, callbacksDue: 2, health: { alerts: [
      { code: "stale_calls", message: "2 stale call(s) waiting for the reconciler" }, { code: "webhook_silent", message: "No Twilio or ElevenLabs webhook for 20 min while 1 call(s) are active" },
      { code: "eleven_credits", message: "ElevenLabs credits are used up. Calls will fail until you top up." },
    ], errors24h: { callsFailed: 2, callsTimedOut: 1, smsFailed: 1 } } });
    expect(n.map((x) => x.id).slice(0, 3), "credit and failure alerts lead").toEqual(["eleven_credits", "calls_failed_24h", expect.stringMatching(/^webhook_silent/)]);
    expect(n.every((x) => x.href.startsWith("/")), "each item links to a page").toBe(true);
    expect(n.find((x) => x.id === "sms_held")?.title).toBe("3 texts held, not sent");
    expect(n.find((x) => x.id === "callbacks_due")?.href).toBe("/queue?state=callback");
    expect(n.find((x) => x.id === "kill_switch")).toBeTruthy();
    expect(n.find((x) => x.id === "calls_failed_24h")?.title).toBe("3 calls failed in the last 24 hours");
    expect(new Set(n.map((x) => x.id)).size, "ids are unique").toBe(n.length);
  });
  it("shows the low-credit warning from Health alerts", () => {
    const n = buildNotices({ ...idle, health: { ...idle.health!, alerts: [{ code: "eleven_credits_low", message: "ElevenLabs credits are 85% used." }] } });
    expect(n).toHaveLength(1); expect(n[0]).toMatchObject({ tone: "warning", href: "/health" });
  });
  it("roles without Health get no Health items", () => {
    const n = buildNotices({ killSwitch: false, smsHeld: 0, callbacksDue: 1, health: null });
    expect(n.map((x) => x.id)).toEqual(["callbacks_due"]);
  });
  it("singular wording and no phone digits", () => {
    const n = buildNotices({ ...idle, smsHeld: 1, health: { alerts: [], errors24h: { callsFailed: 1, callsTimedOut: 0, smsFailed: 0 } } });
    expect(n.map((x) => x.title)).toEqual(["1 call failed in the last 24 hours", "1 text held, not sent"]);
    expect(JSON.stringify(n)).not.toMatch(/\d{7,}/);
  });
});

describe("bell and search wiring", () => {
  const header = read("components/shell/header.tsx"); const side = read("components/shell/sidebar.tsx");
  it("bell is a real button with count label, Esc and outside click", () => {
    expect(header).toContain("aria-expanded={open}"); expect(header).toContain("nothing needs attention"); expect(header).toContain("Nothing needs attention.");
    expect(header, "picking a notice marks it seen so the red count clears").toContain("onClick={() => { markSeen(x); setOpen(false); }}");
    expect(header, "opening the bell alone must not mark anything seen").not.toMatch(/useEffect\(\(\) => \{\s*if \(!open\) return;\s*const all/);
    expect(header, "a notice whose text changed counts as new again").toContain("`${x.id}|${x.title}`");
    expect(header).toContain('e.key === "Escape"'); expect(header).toContain('addEventListener("mousedown", away)');
    expect(header, "static bell is gone").not.toContain("No notifications yet");
  });
  it("layout feeds the bell from shell and Health only", () => {
    const layout = read("app/(app)/layout.tsx");
    expect(layout).toContain("buildNotices("); expect(layout).toContain("<Header state={state} notices={notices} />");
    expect(layout, "Health only loads for roles with health_view").toContain('can(s.role, "health_view") ? cachedShell("health"');
  });
  it("search box is a combobox with arrows, Enter, Esc and debounce", () => {
    expect(side).toContain('role="combobox"'); expect(side).toContain('"ArrowDown"'); expect(side).toContain('e.key === "Escape"');
    expect(side).toContain("aria-activedescendant"); expect(side).toContain("200 : 0"); expect(side).toContain("ctl.abort()");
  });
  it("search route is session-protected and the layout checks missing details", () => {
    expect(read("app/api/search/route.ts")).toContain('requirePerm("view")');
    expect(read("app/(app)/layout.tsx")).toContain("isMissingDetail(");
    expect(read("middleware.ts")).toContain('headers.set("x-pathname"');
  });
});

describe("quick search", () => {
  it("parses ZIP, last digits and escapes wildcards", () => {
    expect(parseQuery(" 91302 ")).toMatchObject({ text: "91302", zip: "91302", phone: true });
    expect(parseQuery("4321")).toMatchObject({ zip: null, phone: true, digits: "4321" });
    expect(parseQuery("100%_")).toMatchObject({ like: "%100\\%\\_%", zip: null, phone: false });
    expect(parseQuery("x".repeat(500)).text.length).toBe(60);
  });
  it("pages follow the role", () => {
    expect(matchPages("health", "viewer"), "viewer cannot jump to Health").toEqual([]);
    expect(matchPages("health", "operator").map((p) => p.href)).toEqual(["/health"]);
    expect(matchPages("", "viewer").map((p) => p.title)).not.toContain("QA checks");
    expect(matchPages("kill", "viewer").map((p) => p.title)).toEqual(["Settings"]);
  });
  const hit = (kind: SearchHit["kind"], i: number): SearchHit => ({ kind, id: `${kind}${i}`, title: "t", sub: "", href: "/" });
  it("caps at 8 and fills unused room", () => {
    const many = (k: SearchHit["kind"], n: number) => Array.from({ length: n }, (_, i) => hit(k, i));
    expect(mergeHits(many("page", 11), many("lead", 6), many("call", 3))).toHaveLength(8);
    expect(mergeHits(many("page", 1), many("lead", 6), []).map((h) => h.kind)).toEqual(["page", ...Array(6).fill("lead")]);
    expect(mergeHits([], many("lead", 12), many("call", 3)).filter((h) => h.kind === "lead")).toHaveLength(6);
  });

  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("finds leads by name, address, ZIP and last 4, calls by name, with numbers masked", async () => {
    const a = await mkLead({ ownerNames: "Maria Quintero", address: "77 Willow Way", zip: "91355", phoneE164: "+18185559876" });
    await mkLead({ ownerNames: "Other Person", zip: "91302" });
    await mkLead({ ownerNames: "Seed Person", sourceFile: "seed", phoneE164: "+18185559877" });
    await mkCall(a, { status: "ended", outcome: "declined" });
    const v = sess("viewer");
    const byName = await quickSearch(v, "quint");
    expect(byName.map((h) => h.kind), "lead then call").toEqual(["lead", "call"]);
    expect(byName[0]).toMatchObject({ title: "Maria Quintero", href: `/leads/${a.id}` });
    expect(byName[1].href).toMatch(/^\/calls\//);
    expect((await quickSearch(v, "willow")).map((h) => h.id)).toEqual([a.id]);
    expect((await quickSearch(v, "91355")).map((h) => h.id)).toEqual([a.id]);
    expect((await quickSearch(v, "9876")).map((h) => h.id), "last four digits").toEqual([a.id]);
    expect((await quickSearch(v, "9877")), "seeded demo lead stays hidden").toEqual([]);
    expect(JSON.stringify(await quickSearch(v, "quint")), "no full number").not.toContain("8185559876");
    expect(JSON.stringify(byName)).toContain("···-9876");
  });
  it("one letter or empty text returns pages only, long text and wildcards are safe", async () => {
    await mkLead({ ownerNames: "Maria Quintero" });
    const v = sess("viewer");
    expect((await quickSearch(v, "")).every((h) => h.kind === "page")).toBe(true);
    expect((await quickSearch(v, "m")).every((h) => h.kind === "page")).toBe(true);
    expect(await quickSearch(v, "%%"), "wildcards are literal").toEqual([]);
    expect(await quickSearch(v, "z".repeat(5000))).toEqual([]);
  });
  it("needs a session with view access", async () => {
    await expect(quickSearch(null as never, "x")).rejects.toThrow();
  });
});

describe("missing detail pages", () => {
  it("splits detail URLs only", () => {
    expect(detailTarget("/leads/abc")).toEqual({ kind: "leads", id: "abc" });
    expect(detailTarget("/calls/export")).toBeNull(); expect(detailTarget("/leads")).toBeNull();
    expect(detailTarget("/calendar/availability")).toBeNull(); expect(detailTarget("/leads/a/b")).toBeNull();
    expect(detailTarget("/campaigns/x/")).toEqual({ kind: "campaigns", id: "x" });
  });
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("is missing for bad ids and unknown records, not for real ones or other pages", async () => {
    const l = await mkLead(); const c = await mkCall(l, {});
    const [camp] = await db.insert(schema.campaign).values({ name: "C" }).returning();
    expect(await isMissingDetail(`/leads/${l.id}`), "real lead").toBe(false);
    expect(await isMissingDetail(`/calls/${c.id}`), "real call").toBe(false);
    expect(await isMissingDetail(`/campaigns/${camp.id}`), "real campaign").toBe(false);
    expect(await isMissingDetail("/leads/00000000-0000-0000-0000-000000000000")).toBe(true);
    expect(await isMissingDetail("/calls/nope")).toBe(true); expect(await isMissingDetail("/campaigns/%E0%A4%A")).toBe(true);
    expect(await isMissingDetail("/calls/export")).toBe(false); expect(await isMissingDetail("/")).toBe(false); expect(await isMissingDetail(null)).toBe(false);
  });
});

describe("shell counts", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("counts callbacks that are due, not future or suppressed ones", async () => {
    await mkLead({ status: "callback", nextCallAt: new Date(NOW.getTime() - 60_000) });
    await mkLead({ status: "callback", nextCallAt: new Date(NOW.getTime() + 3_600_000) });
    await mkLead({ status: "callback", nextCallAt: new Date(NOW.getTime() - 60_000), suppressed: true });
    expect((await shellView(sess("viewer"), NOW)).callbacksDue).toBe(1);
  });
});

describe("shell cache", () => {
  it("shares one load inside the TTL, reloads after it, and after a clear", async () => {
    clearShellCache(); let loads = 0; const load = async () => ++loads;
    expect(await cachedShell("k", load, 1000)).toBe(1); expect(await cachedShell("k", load, 1000 + SHELL_TTL_MS - 1), "inside TTL").toBe(1);
    expect(await cachedShell("k", load, 1000 + SHELL_TTL_MS), "after TTL").toBe(2);
    clearShellCache(); expect(await cachedShell("k", load, 1000 + SHELL_TTL_MS), "after a server action").toBe(3);
    expect(await cachedShell("other", load, 1000), "keys are separate").toBe(4);
  });
  it("never keeps a failure", async () => {
    clearShellCache();
    await expect(cachedShell("e", async () => { throw new Error("db down"); }, 1)).rejects.toThrow("db down");
    await new Promise((r) => setTimeout(r, 0));
    expect(await cachedShell("e", async () => "ok", 2), "next call retries").toBe("ok");
  });
  it("server actions clear it and Floor polls slowly when idle", () => {
    expect(read("app/actions/_util.ts")).toContain("finally { clearShellCache(); }");
    expect(read("components/floor-live.tsx")).toContain('? 3000 : 10_000');
    expect(read("app/(app)/layout.tsx")).toContain('cachedShell("shell"');
  });
});
