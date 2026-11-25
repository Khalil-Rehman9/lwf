import { hashInt } from "./util";
import { PT } from "./time";
import { formatInTimeZone } from "date-fns-tz";

export type CallSource = "campaign" | "call_now" | "call_me" | "seed";
/** A dialable number: the dispatcher refuses anything else (`invalid_phone`) and the Leads tabs use the same test. */
export const VALID_E164 = /^\+[1-9]\d{9,14}$/;
export type SkipReason =
  | "kill_switch" | "no_test_numbers" | "dialer_disabled" | "outside_window" | "holiday" | "dnc" | "suppressed" | "no_consent"
  | "lead_busy" | "max_attempts" | "cooldown" | "landline_script_a" | "no_quota" | "no_capacity" | "settings_unavailable"
  | "provider_not_configured" | "no_callback_number" | "already_booked" | "lead_removed" | "provider_unavailable" | "provider_quota" | "invalid_phone";

/** Gate numbers follow spec 4.1. */
export const GATE = { killSwitch: 1, mode: 2, dialer: 3, window: 4, dnc: 5, suppressed: 6, consent: 7, leadBusy: 8, attempts: 9, landline: 10, capacity: 11 } as const;

export type GateCtx = {
  now: Date; source: CallSource; variant: "A" | "B";
  killSwitch: boolean | undefined;                 // undefined = unknown -> fail closed
  effectiveMode: "test" | "live";
  testNumbers: string[]; testNumberOverride?: string; userNumber?: string; // call_me
  dialerEnabled: boolean;
  window: { startHour: number; endHour: number }; holidays: Set<string>;
  lead: { id: string; phoneE164: string; phoneType: "cell" | "landline" | "unknown"; suppressed: boolean; consent: boolean; attempts: number; lastCalledAt: Date | null; tz?: string | null; status?: "new" | "in_progress" | "booked" | "callback" | "declined" | "removed" | "exhausted" };
  dnc: boolean;                                    // dialed or lead number on DNC (E.164 compare done by loader)
  activeCallForLead: boolean;
  campaign?: { maxAttempts: number; cellOnly: boolean };
  isCallbackDue: boolean; cooldownHours: number;
  minutesUsedMonth: number; minutesCap: number; activeLines: number; maxConcurrent: number;
};
export type GateResult =
  | { ok: true; mode: "test" | "live"; dialNumber: string; skipped: number[] }
  | { ok: false; skipReason: SkipReason; gate: number };

/** Which gates a source must pass. call_now runs everything except the automatic-dispatcher flag; call_me/seed only the safety gates. */
export function gatesFor(source: CallSource, mode: "test" | "live"): Set<number> {
  const all = new Set<number>(Object.values(GATE));
  if (source === "campaign") return all;
  if (source === "call_now") { all.delete(GATE.dialer); return all; }
  // call_me / seed: user-entered number or simulated persona. Never skip kill switch, mode, DNC. Quota/capacity still apply to real dials.
  void mode;
  return new Set<number>([GATE.killSwitch, GATE.mode, GATE.dnc, GATE.leadBusy, ...(source === "call_me" ? [GATE.capacity] : [])]);
}

export function leadTimezone(lead: { tz?: string | null }): string { return lead.tz || PT; }
export function pickTestNumber(leadId: string, testNumbers: string[]): string | null { return testNumbers.length ? testNumbers[hashInt(leadId) % testNumbers.length] : null; }

export type EvalOpts = { skip?: number[] };
/** Pure. Spec 4.1, in order. Fail closed on any missing input. */
export function evaluateGates(ctx: GateCtx, opts: EvalOpts = {}): GateResult {
  const active = gatesFor(ctx.source, ctx.effectiveMode);
  for (const g of opts.skip ?? []) active.delete(g);
  const run = (g: number) => active.has(g);
  const fail = (skipReason: SkipReason, gate: number): GateResult => ({ ok: false, skipReason, gate });

  // 1. kill switch must be OFF (unknown = ON)
  if (run(GATE.killSwitch) && ctx.killSwitch !== false) return fail("kill_switch", 1);

  // 2. mode: TEST remaps to team test numbers, LIVE dials the lead. Call me always dials the number the user typed.
  let dialNumber: string;
  if (ctx.source === "call_me") {
    if (!ctx.userNumber) return fail("no_test_numbers", 2);
    dialNumber = ctx.userNumber;
  } else if (ctx.source === "seed") dialNumber = "simulated"; // agent-to-agent simulation: no phone line is used in either mode
  else if (!run(GATE.mode) || ctx.effectiveMode === "live") dialNumber = ctx.lead.phoneE164;
  else {
    const t = ctx.testNumberOverride ?? pickTestNumber(ctx.lead.id, ctx.testNumbers);
    if (!t || !ctx.testNumbers.includes(t)) return fail("no_test_numbers", 2);
    dialNumber = t;
  }

  // 3. DIALER_ENABLED (automatic dispatcher)
  if (run(GATE.dialer) && !ctx.dialerEnabled) return fail("dialer_disabled", 3);

  // 4. call window in lead local time, not a holiday
  if (run(GATE.window)) {
    const tz = leadTimezone(ctx.lead);
    const date = formatInTimeZone(ctx.now, tz, "yyyy-MM-dd");
    const [h, m] = formatInTimeZone(ctx.now, tz, "H:m").split(":").map(Number);
    const mins = h * 60 + m;
    if (ctx.holidays.has(date)) return fail("holiday", 4);
    if (!(mins >= ctx.window.startHour * 60 && mins < ctx.window.endHour * 60)) return fail("outside_window", 4);
  }

  // 5. The lead number must be a real E.164 number; the dial goes to it in LIVE and the DNC compare below is by E.164. Call me and seed dial something else.
  if (run(GATE.dnc) && (ctx.source === "campaign" || ctx.source === "call_now") && !VALID_E164.test(ctx.lead.phoneE164)) return fail("invalid_phone", 5);
  // 5. DNC (E.164)
  if (run(GATE.dnc) && ctx.dnc) return fail("dnc", 5);
  // 6. suppressed
  if (run(GATE.suppressed) && ctx.lead.suppressed) return fail("suppressed", 6);
  // A lead closed by another campaign or by analysis (booked, took itself off the list) is never called again, whichever campaign row is still pending.
  if (run(GATE.suppressed) && ctx.lead.status === "booked") return fail("already_booked", 6);
  if (run(GATE.suppressed) && ctx.lead.status === "removed") return fail("lead_removed", 6);
  // 7. LIVE requires consent
  if (run(GATE.consent) && ctx.effectiveMode === "live" && !ctx.lead.consent) return fail("no_consent", 7);
  // 8. no call running for this lead
  if (run(GATE.leadBusy) && ctx.activeCallForLead) return fail("lead_busy", 8);

  // 9. attempts and cooldown (a callback that is due bypasses cooldown only). Call now runs this gate too (spec 6.4: full gates).
  if (run(GATE.attempts)) {
    if (ctx.campaign && ctx.lead.attempts >= ctx.campaign.maxAttempts) return fail("max_attempts", 9);
    if (!ctx.isCallbackDue && ctx.lead.lastCalledAt && ctx.now.getTime() - ctx.lead.lastCalledAt.getTime() < ctx.cooldownHours * 3600_000) return fail("cooldown", 9);
  }

  // 10. Script A + cell only -> skip landline
  if (run(GATE.landline) && ctx.variant === "A" && (ctx.campaign?.cellOnly ?? true) && ctx.lead.phoneType === "landline") return fail("landline_script_a", 10);

  // 11. monthly minutes and concurrency
  if (run(GATE.capacity)) {
    if (!(ctx.minutesUsedMonth < ctx.minutesCap)) return fail("no_quota", 11);
    if (!(ctx.activeLines < ctx.maxConcurrent)) return fail("no_capacity", 11);
  }
  return { ok: true, mode: ctx.effectiveMode, dialNumber, skipped: Object.values(GATE).filter((g) => !active.has(g)) };
}

/** Reasons that will never become true for this lead (campaign row is marked skipped); the rest are retried next tick. */
export const PERMANENT_SKIP: ReadonlySet<SkipReason> = new Set<SkipReason>(["dnc", "suppressed", "no_consent", "max_attempts", "landline_script_a", "already_booked", "lead_removed", "invalid_phone"]);
