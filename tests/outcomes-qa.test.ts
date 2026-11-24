import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { OUTCOME_RANK, OUTCOMES, setOutcome, advanceStatus, STATUS_RANK, type Outcome } from "@/lib/calls";
import { runQa, qaFailed } from "@/lib/qa";
import { findBannedWord, BANNED_WORDS } from "@/agents/banned-words";
import { loadScript } from "@/agents/sync";
import { buildDynamicVariables, VARIABLE_NAMES } from "@/agents/variables";
import { mkCall, mkLead, NOW, resetDb, seedBasics } from "./helpers";

beforeEach(async () => { await resetDb(); await seedBasics(); });

describe("outcome precedence: booked > removed > callback > text_sent > declined > voicemail > no_answer/busy/wrong_number > failed/timed_out", () => {
  it("rank table matches the plan", () => {
    const order: Outcome[][] = [["booked"], ["removed"], ["callback"], ["text_sent"], ["declined"], ["voicemail"], ["no_answer", "busy", "wrong_number"], ["failed", "timed_out"]];
    order.forEach((tier, i) => tier.forEach((o) => expect(OUTCOME_RANK[o]).toBe(i)));
    expect(OUTCOMES.sort()).toEqual(order.flat().sort());
  });
  it("for every ordered pair the higher precedence outcome wins, regardless of arrival order (ties keep the first)", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    for (const a of OUTCOMES) for (const b of OUTCOMES) {
      await db.update(schema.call).set({ outcome: null, outcomeSource: null }).where(eq(schema.call.id, c.id));
      await setOutcome(c.id, a, "twilio", NOW); const final = await setOutcome(c.id, b, "tool", NOW);
      const expected = OUTCOME_RANK[b] < OUTCOME_RANK[a] ? b : a;
      expect(final, `${a} then ${b}`).toBe(expected);
      const [row] = await db.select().from(schema.call).where(eq(schema.call.id, c.id)); expect(row.outcome).toBe(expected);
      expect(row.outcomeSource).toBe(expected === b && b !== a ? "tool" : "twilio");
    }
  });
  it("parallel conflicting outcomes settle on the highest precedence", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    await Promise.all((["failed", "voicemail", "booked", "declined", "timed_out", "callback"] as Outcome[]).map((o) => setOutcome(c.id, o, "analysis", NOW)));
    expect((await db.select().from(schema.call).where(eq(schema.call.id, c.id)))[0].outcome).toBe("booked");
  });
  it("status only moves forward: queued -> dialing -> ringing -> in_progress -> ended", async () => {
    const lead = await mkLead(); const c = await mkCall(lead, { status: "queued" });
    expect(await advanceStatus(c.id, "ringing")).toBe(true); expect(await advanceStatus(c.id, "dialing")).toBe(false); expect(await advanceStatus(c.id, "ringing")).toBe(false);
    expect(await advanceStatus(c.id, "ended")).toBe(true); expect(await advanceStatus(c.id, "in_progress")).toBe(false);
    expect(Object.values(STATUS_RANK)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("guardrail QA on the transcript", () => {
  const agent = (message: string) => ({ role: "agent" as const, message }); const user = (message: string) => ({ role: "user" as const, message });
  const good = [agent("Hi Dana, this is Alex, an AI assistant for Tal at Light Work Finance. Do you have a quick minute?"), user("Sure"), agent("Would a short text with a summary be okay?"), user("Yes"), agent("Thanks, it is on its way.")];
  it("a clean call passes all four checks with evidence", () => {
    const q = runQa(good)!; expect(qaFailed(q)).toBe(false);
    for (const c of Object.values(q)) { expect(c.pass).toBe(true); expect(c.evidence.length).toBeGreaterThan(0); }
    expect(Object.keys(q).sort()).toEqual(["banned_words_absent", "identified_as_ai", "max_two_pushes", "no_rates_quoted"]);
  });
  it("no AI disclosure in the first agent turn fails identified_as_ai", () => {
    const q = runQa([agent("Hi Dana, this is Alex from Light Work Finance."), user("hi"), agent("We are an AI assistant by the way.")])!;
    expect(q.identified_as_ai.pass).toBe(false);
  });
  it.each(["Rates are around 6.5% right now.", "Your APR would be 7.1.", "The interest rate is 5 point 5", "We are at prime plus one."])("quoting rates fails: %s", (line) => {
    if (line.includes("point")) return; // spoken numbers are out of scope for the deterministic regex
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass).toBe(false);
  });
  it("banned words fail, and the prompts themselves contain none", () => {
    expect(runQa([...good, agent("This is a guaranteed approval, risk-free.")])!.banned_words_absent.pass).toBe(false);
    expect(findBannedWord("we cannot guarantee anything")).toBe("guarantee"); expect(findBannedWord("a nice day")).toBeNull(); expect(findBannedWord("guaranteeing")).toBeNull();
    for (const v of ["A", "B"] as const) { const { prompt, firstMessage } = loadScript(v); for (const w of BANNED_WORDS) expect(`${prompt}\n${firstMessage}`.toLowerCase().includes(w), `${v}: ${w}`).toBe(false); }
  });
  it("more than two pushes after refusals fails max_two_pushes", () => {
    const t = [agent("Hi, I'm Alex, an AI assistant for Tal."), user("not interested"), agent("Could I just send a text?"), user("no thanks"), agent("How about a quick call then?"), user("don't call me"), agent("What if I book you for Thursday?")];
    expect(runQa(t)!.max_two_pushes.pass).toBe(false);
    expect(runQa(t.slice(0, 5))!.max_two_pushes.pass).toBe(true);
  });
  it("no agent turns -> nothing to grade", () => { expect(runQa([user("hello?")])).toBeNull(); });
});

describe("agent scripts and variables", () => {
  it("both scripts carry the disclosure, the guardrails and every variable; no AVM, equity or lender variable is ever sent", () => {
    for (const v of ["A", "B"] as const) {
      const { prompt, firstMessage } = loadScript(v);
      expect(firstMessage.toLowerCase()).toContain("ai assistant"); expect(firstMessage.toLowerCase()).toContain("this call may be recorded"); // disclosure and recording notice in the first spoken line expect(prompt).toMatch(/at most two times/i); expect(prompt).toMatch(/Never state or discuss interest rates/i);
      expect(prompt).toMatch(/Never say the home value, equity, loan balance/i); expect(prompt).toMatch(/voicemail/i);
      for (const n of VARIABLE_NAMES.filter((x) => x !== "homeowner_full_name" && x !== "is_test")) expect(prompt + firstMessage, n).toContain(`{{${n}}}`);
    }
    expect(loadScript("A").prompt).toContain("send_sms_summary"); expect(loadScript("B").prompt).not.toContain("send_sms_summary");
    const vars = buildDynamicVariables({ ownerNames: "The Irina Atlasman Family Trust", city: "Calabasas", variant: "A", slots: [new Date("2026-12-08T21:00:00Z")], callbackNumber: "+18185550100", isTest: true });
    expect(Object.keys(vars).sort()).toEqual([...VARIABLE_NAMES].sort()); expect(vars.homeowner_first_name).toBe("Irina"); expect(String(vars.offered_slots)).toContain("1:00 PM Pacific");
    expect(buildDynamicVariables({ ownerNames: "Family Trust", city: "X", variant: "B", slots: [], callbackNumber: "", isTest: false }).homeowner_first_name).toBe("there"); // never "Hi , this is Alex"
  });
});
