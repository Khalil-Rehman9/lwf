/** Display helpers. Times arrive pre-formatted in Pacific from the server; nothing here touches phone numbers. */
export const fmtDuration = (sec: number | null | undefined): string => {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60); const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};
export const money = (n: number | null | undefined): string => (n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`);
export const pctText = (n: number | null | undefined): string => (n == null ? "—" : `${Math.round(n)}%`);
export const human = (v: string | null | undefined): string => (v ? v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—");

export const OUTCOME_LABEL: Record<string, string> = {
  booked: "Booked with Tal", text_sent: "Text sent", callback: "Asked for a call back", declined: "Declined", voicemail: "Voicemail", no_answer: "No answer",
  busy: "Busy", wrong_number: "Wrong number", removed: "Removed (DNC)", failed: "Failed", timed_out: "Timed out",
};
export const OUTCOMES = Object.keys(OUTCOME_LABEL);
export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "brand";
export const OUTCOME_TONE: Record<string, Tone> = {
  booked: "good", text_sent: "brand", callback: "info", declined: "neutral", voicemail: "neutral", no_answer: "neutral", busy: "neutral", wrong_number: "warn", removed: "bad", failed: "bad", timed_out: "warn",
};
export const SKIP_LABEL: Record<string, string> = {
  dnc: "On DNC list", suppressed: "Suppressed", no_consent: "No consent", max_attempts: "Max attempts", landline_script_a: "Landline (script A)", campaign_stopped: "Campaign stopped",
  provider_not_configured: "Voice provider is not configured (agent or phone number id missing)", no_callback_number: "Callback number (voicemail line) is not set", already_booked: "Already booked", invalid_phone: "Phone number is not valid", lead_removed: "Asked to be removed", provider_unavailable: "Voice provider is busy, will retry",
};
export const skipText = (r: string) => SKIP_LABEL[r] ?? human(r);

/** "A books 2× more", "About the same", from the two booked counts (the rounded percentages shown elsewhere are never the input). */
export function compareScripts(v: { variant: string; calls: number; booked: number }[]): string {
  const [a, b] = v; const n = `${a.calls} vs ${b.calls} calls`;
  if (!a.calls && !b.calls) return "No calls in this range";
  if (!a.calls || !b.calls) return n;
  const ra = a.booked / a.calls; const rb = b.booked / b.calls;
  if (ra === rb) return `About the same · ${n}`;
  const [hi, lo, rHi, rLo] = ra > rb ? [a, b, ra, rb] : [b, a, rb, ra];
  if (!rLo) return `${hi.variant} booked, ${lo.variant} did not · ${n}`;
  const x = rHi / rLo; return `${hi.variant} books ${x >= 1.95 ? `${Math.round(x)}×` : `${Math.round((x - 1) * 100)}%`} more · ${n}`;
}

/** Call now twice in the same minute returns the call already placed; say so instead of "Call placed." again. */
export const callPlacedText = (existing?: boolean): string => (existing ? "Already called in this minute. Open Calls to follow it." : "Call placed.");

/** Friendly text for a failed dial (DialOutcome.skipReason). */
export const dialFailText = (r: string): string =>
  ({ kill_switch: "Kill switch is on, nothing was dialed.", dialer_off: "Dialer is off.", dial_failed: "The provider refused the call.", invalid_input: "Invalid input.", provider_unavailable: "The voice provider is busy or down. Nothing was dialed; try again in a minute.", provider_quota: "ElevenLabs credits are used up. Top up in your ElevenLabs account, then try again." } as Record<string, string>)[r] ?? `Not dialed: ${skipText(r)}`;
