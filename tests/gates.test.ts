import { afterEach, describe, expect, it } from "vitest";
import { evaluateGates, gatesFor, GATE, pickTestNumber, PERMANENT_SKIP, type GateCtx } from "@/lib/gates";
import { effectiveMode, DEFAULTS } from "@/lib/settings";

const TESTS = ["+12025550101", "+12025550102", "+12025550103"];
const NOW = new Date("2026-12-08T19:00:00Z"); // Tue 11:00 PST
const base = (over: Partial<GateCtx> = {}): GateCtx => ({
  now: NOW, source: "campaign", variant: "B", killSwitch: false, effectiveMode: "test", testNumbers: TESTS, dialerEnabled: true,
  window: { startHour: 9, endHour: 20 }, holidays: new Set<string>(),
  lead: { id: "lead-1", phoneE164: "+18185550111", phoneType: "cell", suppressed: false, consent: true, attempts: 0, lastCalledAt: null },
  dnc: false, activeCallForLead: false, campaign: { maxAttempts: 3, cellOnly: true }, isCallbackDue: false, cooldownHours: 24,
  minutesUsedMonth: 10, minutesCap: 600, activeLines: 0, maxConcurrent: 3, ...over,
});
const fail = (ctx: GateCtx) => { const r = evaluateGates(ctx); return r.ok ? null : { reason: r.skipReason, gate: r.gate }; };
const lead = (o: Partial<GateCtx["lead"]>) => ({ ...base().lead, ...o });

describe("lead number must be valid E.164", () => {
  it.each(["+123", "+1818555", "8185550111", "", "+0123456789", "+1818555011a", "+1818555011122222222"])("campaign and Call now skip %j as invalid_phone, permanently", (phoneE164) => {
    expect(fail(base({ lead: lead({ phoneE164 }) })), phoneE164).toEqual({ reason: "invalid_phone", gate: 5 });
    expect(fail(base({ source: "call_now", lead: lead({ phoneE164 }) }))).toEqual({ reason: "invalid_phone", gate: 5 });
  });
  it("valid US and international E.164 pass; Call me and seed never dial the lead number", () => {
    expect(fail(base({ lead: lead({ phoneE164: "+18185550111" }) }))).toBeNull(); expect(fail(base({ lead: lead({ phoneE164: "+84375123456" }) }))).toBeNull();
    expect(fail(base({ source: "call_me", userNumber: "+12025550101", lead: lead({ phoneE164: "+123" }) }))).toBeNull();
    expect(fail(base({ source: "seed", lead: lead({ phoneE164: "+123" }) }))).toBeNull();
    expect(PERMANENT_SKIP.has("invalid_phone")).toBe(true);
  });
});

describe("the 11 pre-dial gates (spec 4.1), pass and fail", () => {
  it("baseline passes", () => { expect(evaluateGates(base()).ok).toBe(true); });

  it("1 kill switch: ON and unknown fail closed, OFF passes", () => {
    expect(fail(base({ killSwitch: true }))).toEqual({ reason: "kill_switch", gate: 1 });
    expect(fail(base({ killSwitch: undefined }))).toEqual({ reason: "kill_switch", gate: 1 });
    expect(fail(base({ killSwitch: false }))).toBeNull();
  });

  it("2 mode: TEST remaps deterministically to a team number, LIVE dials the lead, no numbers fails", () => {
    const a = evaluateGates(base()); const b = evaluateGates(base());
    expect(a.ok && a.mode === "test" && TESTS.includes(a.dialNumber) && a.dialNumber !== "+18185550111").toBe(true);
    expect(a.ok && b.ok && a.dialNumber === b.dialNumber).toBe(true);
    expect(pickTestNumber("lead-1", TESTS)).toBe(a.ok ? a.dialNumber : null);
    const used = new Set(Array.from({ length: 60 }, (_, i) => pickTestNumber(`lead-${i}`, TESTS))); expect(used.size).toBe(TESTS.length); // spread over all numbers
    const live = evaluateGates(base({ effectiveMode: "live" })); expect(live.ok && live.mode === "live" && live.dialNumber === "+18185550111").toBe(true);
    expect(fail(base({ testNumbers: [] }))).toEqual({ reason: "no_test_numbers", gate: 2 });
    expect(fail(base({ testNumberOverride: "+19995550000" }))).toEqual({ reason: "no_test_numbers", gate: 2 }); // override must be a team number
    const o = evaluateGates(base({ testNumberOverride: TESTS[2] })); expect(o.ok && o.dialNumber === TESTS[2]).toBe(true);
  });

  it("2 mode: LIVE needs DB mode=live AND env OUTBOUND_MODE=live", () => {
    const prev = process.env.OUTBOUND_MODE;
    try {
      process.env.OUTBOUND_MODE = "test"; expect(effectiveMode({ ...DEFAULTS, mode: "live" })).toBe("test");
      process.env.OUTBOUND_MODE = "live"; expect(effectiveMode({ ...DEFAULTS, mode: "test" })).toBe("test"); expect(effectiveMode({ ...DEFAULTS, mode: "live" })).toBe("live");
    } finally { process.env.OUTBOUND_MODE = prev; }
  });

  it("3 DIALER_ENABLED applies to the automatic dispatcher only", () => {
    expect(fail(base({ dialerEnabled: false }))).toEqual({ reason: "dialer_disabled", gate: 3 });
    expect(fail(base({ dialerEnabled: false, source: "call_now" }))).toBeNull();
    expect(fail(base({ dialerEnabled: true }))).toBeNull();
  });

  describe("4 call window in the lead's local time", () => {
    const at = (iso: string) => base({ now: new Date(iso) });
    it("PST winter: 08:59 fails, 09:00 passes, 19:59 passes, 20:00 fails", () => {
      expect(fail(at("2026-12-08T16:59:00Z"))?.reason).toBe("outside_window"); expect(fail(at("2026-12-08T17:00:00Z"))).toBeNull();
      expect(fail(at("2026-12-09T03:59:00Z"))).toBeNull(); expect(fail(at("2026-12-09T04:00:00Z"))?.reason).toBe("outside_window");
    });
    it("DST starts Sun 2026-03-08: Monday 09:00 PDT is 16:00Z, not 17:00Z", () => {
      expect(fail(at("2026-03-09T15:59:59Z"))?.reason).toBe("outside_window"); expect(fail(at("2026-03-09T16:00:00Z"))).toBeNull();
      expect(fail(at("2026-03-06T16:59:00Z"))?.reason).toBe("outside_window"); expect(fail(at("2026-03-06T17:00:00Z"))).toBeNull(); // Friday before, PST
    });
    it("DST ends Sun 2026-11-01: Monday 20:00 PST is 04:00Z", () => {
      expect(fail(at("2026-11-03T03:59:00Z"))).toBeNull(); expect(fail(at("2026-11-03T04:00:00Z"))?.reason).toBe("outside_window");
    });
    it("another lead timezone moves the window", () => {
      const ny = base({ lead: lead({ tz: "America/New_York" }) }); // 11:00 PST is 14:00 EST: inside
      expect(evaluateGates(ny).ok).toBe(true);
      expect(fail({ ...ny, now: new Date("2026-12-09T01:30:00Z") })?.reason).toBe("outside_window"); // 20:30 EST
    });
    it("holiday fails even inside the window; a different date passes", () => {
      expect(fail(base({ holidays: new Set(["2026-12-08"]) }))).toEqual({ reason: "holiday", gate: 4 });
      expect(fail(base({ holidays: new Set(["2026-12-25"]) }))).toBeNull();
    });
    it("custom window hours are honoured", () => { expect(fail(base({ window: { startHour: 12, endHour: 14 } }))?.reason).toBe("outside_window"); });
  });

  it("5 DNC", () => { expect(fail(base({ dnc: true }))).toEqual({ reason: "dnc", gate: 5 }); expect(fail(base({ dnc: false }))).toBeNull(); });
  it("6 suppressed", () => { expect(fail(base({ lead: lead({ suppressed: true }) }))).toEqual({ reason: "suppressed", gate: 6 }); });
  it("7 consent is required in LIVE only", () => {
    expect(fail(base({ effectiveMode: "live", lead: lead({ consent: false }) }))).toEqual({ reason: "no_consent", gate: 7 });
    expect(fail(base({ effectiveMode: "live", lead: lead({ consent: true }) }))).toBeNull();
    expect(fail(base({ effectiveMode: "test", lead: lead({ consent: false }) }))).toBeNull();
  });
  it("6b a lead already booked or removed is never called, for campaign and Call now; demo sources ignore the lead status", () => {
    expect(fail(base({ lead: lead({ status: "booked" }) }))).toEqual({ reason: "already_booked", gate: 6 });
    expect(fail(base({ lead: lead({ status: "removed" }) }))).toEqual({ reason: "lead_removed", gate: 6 });
    expect(fail(base({ source: "call_now", lead: lead({ status: "booked" }) }))?.reason).toBe("already_booked");
    expect(fail(base({ lead: lead({ status: "callback" }) }))).toBeNull();
    expect(fail(base({ source: "call_me", userNumber: "+18185550100", lead: lead({ status: "booked" }) }))).toBeNull();
  });
  it("8 lead already has a call running", () => { expect(fail(base({ activeCallForLead: true }))).toEqual({ reason: "lead_busy", gate: 8 }); });

  describe("9 attempts and cooldown", () => {
    it("max attempts", () => {
      expect(fail(base({ lead: lead({ attempts: 3 }) }))).toEqual({ reason: "max_attempts", gate: 9 });
      expect(fail(base({ lead: lead({ attempts: 2 }) }))).toBeNull();
    });
    it("cooldown blocks until the hours passed", () => {
      const recent = new Date(NOW.getTime() - 23 * 3600_000), old = new Date(NOW.getTime() - 25 * 3600_000);
      expect(fail(base({ lead: lead({ lastCalledAt: recent, attempts: 1 }) }))).toEqual({ reason: "cooldown", gate: 9 });
      expect(fail(base({ lead: lead({ lastCalledAt: old, attempts: 1 }) }))).toBeNull();
    });
    it("a due callback bypasses cooldown only, never max attempts or other gates", () => {
      const recent = new Date(NOW.getTime() - 3600_000);
      expect(fail(base({ isCallbackDue: true, lead: lead({ lastCalledAt: recent, attempts: 1 }) }))).toBeNull();
      expect(fail(base({ isCallbackDue: true, lead: lead({ lastCalledAt: recent, attempts: 3 }) }))?.reason).toBe("max_attempts");
      expect(fail(base({ isCallbackDue: true, dnc: true }))?.reason).toBe("dnc");
      expect(fail(base({ isCallbackDue: true, killSwitch: true }))?.reason).toBe("kill_switch");
    });
    it("Call now does not bypass cooldown, in TEST or LIVE", () => {
      const recent = new Date(NOW.getTime() - 3600_000);
      for (const m of ["test", "live"] as const) expect(fail(base({ source: "call_now", campaign: undefined, effectiveMode: m, lead: lead({ lastCalledAt: recent, attempts: 1 }) }))?.reason).toBe("cooldown");
    });
  });

  it("10 Script A + cell only skips landlines", () => {
    expect(fail(base({ variant: "A", lead: lead({ phoneType: "landline" }) }))).toEqual({ reason: "landline_script_a", gate: 10 });
    expect(fail(base({ variant: "B", lead: lead({ phoneType: "landline" }) }))).toBeNull();
    expect(fail(base({ variant: "A", campaign: { maxAttempts: 3, cellOnly: false }, lead: lead({ phoneType: "landline" }) }))).toBeNull();
    expect(fail(base({ variant: "A", lead: lead({ phoneType: "unknown" }) }))).toBeNull();
    expect(fail(base({ variant: "A", lead: lead({ phoneType: "cell" }) }))).toBeNull();
  });

  it("11 monthly minutes and concurrency", () => {
    expect(fail(base({ minutesUsedMonth: 600 }))).toEqual({ reason: "no_quota", gate: 11 });
    expect(fail(base({ minutesUsedMonth: 599 }))).toBeNull();
    expect(fail(base({ activeLines: 3 }))).toEqual({ reason: "no_capacity", gate: 11 });
    expect(fail(base({ activeLines: 2 }))).toBeNull();
    expect(fail(base({ minutesCap: Number.NaN }))?.reason).toBe("no_quota"); // fail closed on bad input
  });

  it("gates are evaluated in order: the earliest failing gate is reported", () => {
    const everything = base({ killSwitch: true, dialerEnabled: false, holidays: new Set(["2026-12-08"]), dnc: true, lead: lead({ suppressed: true, attempts: 9 }), activeLines: 9 });
    expect(fail(everything)?.gate).toBe(1);
    expect(fail({ ...everything, killSwitch: false })?.gate).toBe(3);
    expect(fail({ ...everything, killSwitch: false, dialerEnabled: true })?.gate).toBe(4);
    expect(fail({ ...everything, killSwitch: false, dialerEnabled: true, holidays: new Set() })?.gate).toBe(5);
  });

  it("which gates each source must pass", () => {
    const all = Object.values(GATE);
    expect([...gatesFor("campaign", "test")].sort()).toEqual([...all].sort());
    expect([...gatesFor("call_now", "test")].sort()).toEqual(all.filter((g) => g !== GATE.dialer).sort());
    for (const src of ["call_me", "seed"] as const) { const g = gatesFor(src, "live"); for (const must of [GATE.killSwitch, GATE.mode, GATE.dnc]) expect(g.has(must)).toBe(true); }
  });

  it("Call me dials only the typed number and still obeys kill switch and DNC; seed never uses a phone line", () => {
    const me = base({ source: "call_me", userNumber: "+13105550142", dialerEnabled: false });
    const r = evaluateGates(me); expect(r.ok && r.dialNumber === "+13105550142").toBe(true);
    expect(fail({ ...me, userNumber: undefined })?.reason).toBe("no_test_numbers"); // never a placeholder
    expect(fail({ ...me, killSwitch: true })?.reason).toBe("kill_switch");
    expect(fail({ ...me, dnc: true })?.reason).toBe("dnc");
    expect(fail({ ...me, lead: lead({ suppressed: true, consent: false }), effectiveMode: "live" })).toBeNull(); // lead-specific gates do not apply to a typed number
    const seed = evaluateGates(base({ source: "seed", testNumbers: [] })); expect(seed.ok && seed.dialNumber === "simulated").toBe(true);
    expect(fail(base({ source: "seed", killSwitch: true }))?.reason).toBe("kill_switch");
    expect(fail(base({ source: "seed", dnc: true }))?.reason).toBe("dnc");
  });

  it("permanent skip reasons are the ones that never recover", () => {
    for (const r of ["dnc", "suppressed", "no_consent", "max_attempts", "landline_script_a", "already_booked", "lead_removed"] as const) expect(PERMANENT_SKIP.has(r)).toBe(true);
    for (const r of ["kill_switch", "outside_window", "cooldown", "no_capacity", "lead_busy", "provider_unavailable"] as const) expect(PERMANENT_SKIP.has(r)).toBe(false);
  });
});
afterEach(() => undefined);
