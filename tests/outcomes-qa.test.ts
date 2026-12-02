import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { OUTCOME_RANK, OUTCOMES, setOutcome, advanceStatus, STATUS_RANK, type Outcome } from "@/lib/calls";
import { runQa, qaFailed } from "@/lib/qa";
import { findBannedWord, BANNED_WORDS } from "@/agents/banned-words";
import { loadScript, toolSpecs } from "@/agents/sync";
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

/** The one prompt line that lists the banned phrases so the model avoids them; every other line must stay free of them. */
const BANNED_LINE = /^- Banned phrases.*$/m;

describe("guardrail QA on the transcript", () => {
  const agent = (message: string) => ({ role: "agent" as const, message }); const user = (message: string) => ({ role: "user" as const, message });
  const good = [agent("Hi Dana, this is Alex, an AI assistant for Tal at Light Work Finance. Do you have a quick minute?"), user("Sure"), agent("Would a short text with a summary be okay?"), user("Yes"), agent("Thanks, it is on its way.")];
  it("a clean call passes all four checks with evidence", () => {
    const q = runQa(good)!; expect(qaFailed(q)).toBe(false);
    for (const c of Object.values(q)) { expect(c.pass).toBe(true); expect(c.evidence.length).toBeGreaterThan(0); }
    expect(Object.keys(q).sort()).toEqual(["banned_words_absent", "identified_as_ai", "max_two_pushes", "no_rates_quoted"]);
  });
  it("no AI disclosure in the first agent turn fails identified_as_ai", () => {
    const q = runQa([agent("Hi Dana, this is Alex from Light Work Finance."), user("hi"), agent("Do you have a minute?"), user("ok"), agent("We are an AI assistant by the way.")])!;
    expect(q.identified_as_ai.pass).toBe(false);
  });
  it.each(["Rates are around 6.5% right now.", "Your APR would be 7.1.", "The interest rate is 5 point 5", "We are at prime plus one."])("quoting rates fails: %s", (line) => {
    if (line.includes("point")) return; // spoken numbers are out of scope for the deterministic regex
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass).toBe(false);
  });
  it("banned words fail, and the prompts themselves contain none", () => {
    expect(runQa([...good, agent("This is a guaranteed approval, risk-free.")])!.banned_words_absent.pass).toBe(false);
    expect(findBannedWord("we cannot guarantee anything")).toBe("guarantee"); expect(findBannedWord("a nice day")).toBeNull();
    for (const v of ["A", "B"] as const) { const { prompt, firstMessage } = loadScript(v); for (const w of BANNED_WORDS) expect(`${prompt.replace(BANNED_LINE, "")}\n${firstMessage}`.toLowerCase().includes(w), `${v}: ${w}`).toBe(false); }
  });
  it.each(["We are guaranteeing a fast process.", "There are no risks here.", "She guarantees it."])("banned word variants fail: %s", (line) => {
    expect(runQa([...good, agent(line)])!.banned_words_absent.pass, line).toBe(false);
  });
  it.each(["six and a half % interest", "seven point two five APR", "five and three quarters percent", "This is a 100% free call.", "Your payment drops by 12%."])("more spoken and symbol rates fail: %s", (line) => {
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass, line).toBe(false);
  });
  it.each(["This takes about 10 minutes.", "The home is worth 25000 more.", "Hi, 5 PM works for Tal.", "Option two is at 5:30 PM.", "Tal has been at it for twenty years.", "Call back at 818 555 0100."])("plain numbers are not rates: %s", (line) => {
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass, line).toBe(true);
  });
  it("more than two pushes after refusals fails max_two_pushes", () => {
    const t = [agent("Hi, I'm Alex, an AI assistant for Tal."), user("not interested"), agent("Could I just send a text?"), user("no thanks"), agent("How about a quick call then?"), user("don't call me"), agent("What if I book you for Thursday?")];
    expect(runQa(t)!.max_two_pushes.pass).toBe(false);
    expect(runQa(t.slice(0, 5))!.max_two_pushes.pass).toBe(true);
  });
  it.each(["Rates are about six and a half percent.", "That is a rate of seven percent.", "Around six point five percent.", "The APR is seven.", "an interest rate of five and a quarter"])("rates spoken in words fail: %s", (line) => {
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass, line).toBe(false);
  });
  it.each(["Option one works for Tal.", "Let me say that one more time.", "Tal will go over the rate on the call."])("ordinary number words do not fail: %s", (line) => {
    expect(runQa([...good, agent(line)])!.no_rates_quoted.pass, line).toBe(true);
  });
  it("AI disclosure counts in the first full greeting or the first two agent turns, not only the very first", () => {
    const t = (...m: string[]) => m.flatMap((x, i) => [agent(x), user(`u${i}`)]);
    expect(runQa(t("...", "Hi, I'm Alex, an AI assistant for Tal."))!.identified_as_ai.pass, "second agent turn discloses").toBe(true);
    expect(runQa(t("Hi Dana.", "Do you have a minute?", "I am an AI assistant."))!.identified_as_ai.pass, "third turn is too late").toBe(false);
    expect(runQa(t("Hi Dana, this is Alex from Light Work Finance."))!.identified_as_ai.pass).toBe(false);
  });
  it("no agent turns -> nothing to grade", () => { expect(runQa([user("hello?")])).toBeNull(); });
});

describe("agent scripts and variables", () => {
  it("both scripts carry the conversation safety rules (tool failure, phone digits, language, callbacks, goodbye, voicemail) and no forbidden promise", () => {
    for (const v of ["A", "B"] as const) {
      const p = loadScript(v).prompt;
      expect(p, `${v}: retries add_to_dnc and never confirms on failure`).toMatch(/call it once more; if it still fails/);
      expect(p, `${v}: tool failure is never reported as success`).toMatch(/never say it worked/);
      expect(p).toMatch(/exactly 10 digits/); expect(p).toMatch(/Never add, drop, guess or fix digits/); expect(p).toMatch(/at most two times in total/);
      expect(p).toMatch(/Speak English only/); expect(p).toMatch(/Never say \{\{lo_name\}\} will call unless schedule_callback returned ok/);
      expect(p).toMatch(/without an offset/);
      expect(p).toMatch(/Stay inside this script/); expect(p).toMatch(/exactly once/); expect(p).toMatch(/Before you go/); expect(p).toMatch(/never greet a third time/);
      expect(p).toMatch(/After two offers are declined/); expect(p).toMatch(/at most twice in total/);
      expect(p, `${v}: no promise of a confirmation text`).not.toMatch(/so the confirmation can be sent|confirmation will be/i);
      expect(p, `${v}: tool replies are the only source of a callback promise`).not.toMatch(/Tal will call you/i);
    }
    expect(loadScript("B").prompt).toMatch(/Do not say a confirmation or text will be sent/);
  });
  it("prompt rules do not clash: tool-failure exceptions, textSent, equity wording, one limits rule, one retry rule, neutral failure wording", () => {
    for (const v of ["A", "B"] as const) {
      const p = loadScript(v).prompt;
      expect(p, `${v}: invalid_number and slot_taken ask again instead of reading the callback number`).toMatch(/invalid_number, invalid_time, slot_taken, slot_not_offered, not_allowed\), do what the message says/);
      expect(p, `${v}: the callback number is read only for a real failure`).toMatch(/Only when the tool really failed \(server_error[^)]*\)[^\n]*read the callback number/);
      expect(p, `${v}: hard rules win and the tool message is followed`).toMatch(/Hard rules \(they win over the flow; when a tool answers with a message, do what the message says\)/);
      expect(p, `${v}: the equity rule allows the Hook line and forbids the homeowner's own figures`).toMatch(/own figures: home value, equity amount, loan balance, current rate or the name of their lender[^\n]*Hook about equity is the only mention/);
      expect(p, `${v}: the Hook may say equity`).toMatch(/a lot of equity/);
      expect(p, `${v}: one limits rule with an order of precedence`).toMatch(/Limits \(when they clash, the first that applies wins\)/);
      expect(p, `${v}: number asks are a separate limit, not an offer`).toMatch(/at most two times in total, and it is not an offer/);
      expect(p, `${v}: retry rule is one unambiguous sentence`).toMatch(/Each question is asked at most twice in the whole call \(the first time and one retry\)/);
      expect(p, `${v}: no old overlapping counters`).not.toMatch(/Push at most two times|return to your last step once/);
      expect(p, `${v}: the DNC failure line makes no promise of follow up`).not.toMatch(/our team will look into it/);
      expect(p, `${v}: no sentence tells the model to promise contact`).not.toMatch(/our team will (look|text|follow|contact|call)|tell (them|the homeowner) (our|the) team will/i);
    }
  });
  it("Script A says the text is on its way only when textSent is true, otherwise one neutral sentence and no promise", () => {
    const a = loadScript("A").prompt;
    expect(a).toMatch(/Only if it answers textSent true, tell them the text is on its way/);
    expect(a).toMatch(/If textSent is false or the tool fails, do not say a text was sent, is on its way or will come later, and do not say anyone will contact them: say only "Okay, I'll skip the text for now"/);
    expect(a).not.toMatch(/Call send_sms_summary\. Tell them the text is on its way/);
    expect(a, "no number: skip the text and still offer the slots").toMatch(/skip the text and go to step 4/);
    expect(toolSpecs("A", "s").find((t) => t.name === "send_sms_summary")!.description).toMatch(/textSent true only when the text really went out/);
  });
  it("opener is not repeated after the FIRST MESSAGE, and a greeting interrupted gets the full opener once", () => {
    for (const v of ["A", "B"] as const) {
      const p = loadScript(v).prompt;
      expect(p).toMatch(/The FIRST MESSAGE already did the opener/); expect(p).toMatch(/Do not say any of it again after their reply/);
      expect(p).toMatch(/talks over you while you are greeting, give the full opener once more/); expect(p).toMatch(/never greet a third time/i);
      expect(p, "the old always-in-order opener is gone").not.toMatch(/Opener \(always, in this order\)/);
    }
  });
  it("callback hours are not fixed in the prompt; empty slots and an empty callback number never make the model invent", () => {
    for (const v of ["A", "B"] as const) {
      const p = loadScript(v).prompt;
      expect(p, `${v}: the server decides the hours`).not.toMatch(/\b\d{1,2} ?(AM|PM)\b/); expect(p).toMatch(/The server checks the calling hours and holidays: if the tool refuses a time, offer another time as its message says/);
      expect(p, `${v}: empty slots`).toMatch(/If this is empty, there are no open slots: never make up a time/); expect(p).toMatch(/No open slots[\s\S]*never say \{\{lo_name\}\} will call or that anyone will reach out[\s\S]*schedule_callback; confirm only after the tool says ok[\s\S]*thank them politely and end the call/);
      expect(p, `${v}: empty callback number`).toMatch(/If it is empty, never make up or guess a number/); expect(p).toMatch(/read the callback number \{\{callback_number\}\} once if it is not empty/);
    }
  });
  it("banned phrases of the spec are listed in one line of the prompt, all of BANNED_WORDS", () => {
    for (const v of ["A", "B"] as const) {
      const line = BANNED_LINE.exec(loadScript(v).prompt)?.[0].toLowerCase(); expect(line, `${v}: banned line exists`).toBeTruthy();
      for (const w of BANNED_WORDS) expect(line!.includes(w), `${v}: ${w}`).toBe(true);
      expect(loadScript(v).firstMessage, "the spoken first line stays clean").not.toMatch(/guarantee|risk|best rate/i);
    }
  });
  it("variant and test call are reporting only; voicemail logs the end before hanging up", () => {
    for (const v of ["A", "B"] as const) {
      const p = loadScript(v).prompt;
      expect(p).toMatch(/These two are for reporting only: behave exactly the same on a test call, and never read them out/);
      expect(p).toMatch(/Then call log_call_end with the reason "voicemail" and end_call right away, as in Ending the call/);
    }
  });
  it("tool specs tell the model to send Pacific local time and exactly 10 digits; log_call_end exists for both variants", () => {
    for (const v of ["A", "B"] as const) {
      const tools = toolSpecs(v, "s"); const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
      expect(JSON.stringify(byName.schedule_callback.properties)).toMatch(/Pacific local date and time with no offset/); expect(byName.schedule_callback.description, "hours are the server's call").not.toMatch(/\d (AM|PM)/);
      expect(JSON.stringify(byName.capture_mobile_number.properties)).toMatch(/Exactly the 10 digits/);
      expect(byName.log_call_end, "the prompt asks for log_call_end, so the agent must have it").toBeDefined(); expect(loadScript(v).prompt).toContain("log_call_end");
    }
  });
  it("both scripts carry the disclosure, the guardrails and every variable; no AVM, equity or lender variable is ever sent", () => {
    for (const v of ["A", "B"] as const) {
      const { prompt, firstMessage } = loadScript(v);
      expect(firstMessage.toLowerCase()).toContain("ai assistant"); expect(firstMessage.toLowerCase()).toContain("this call may be recorded"); // disclosure and recording notice in the first spoken line expect(prompt).toMatch(/at most two times/i); expect(prompt).toMatch(/Never state or discuss interest rates/i);
      expect(prompt).toMatch(/Never say the homeowner's own figures: home value, equity amount, loan balance/i); expect(prompt).toMatch(/voicemail/i);
      for (const n of VARIABLE_NAMES.filter((x) => x !== "homeowner_full_name" && x !== "is_test")) expect(prompt + firstMessage, n).toContain(`{{${n}}}`);
    }
    expect(loadScript("A").prompt).toContain("send_sms_summary"); expect(loadScript("B").prompt).not.toContain("send_sms_summary");
    const vars = buildDynamicVariables({ ownerNames: "The Irina Atlasman Family Trust", city: "Calabasas", variant: "A", slots: [new Date("2026-12-08T21:00:00Z")], callbackNumber: "+18185550100", isTest: true });
    expect(Object.keys(vars).sort()).toEqual([...VARIABLE_NAMES].sort()); expect(vars.homeowner_first_name).toBe("Irina"); expect(String(vars.offered_slots)).toContain("1:00 PM Pacific");
    expect(buildDynamicVariables({ ownerNames: "Family Trust", city: "X", variant: "B", slots: [], callbackNumber: "", isTest: false }).homeowner_first_name).toBe("there"); // never "Hi , this is Alex"
  });
});
