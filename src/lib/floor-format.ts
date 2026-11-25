/** Small pure text helpers for the Floor (client and server). */
/** "1st", "2nd", "3rd", "4th", "11th"… */
export const ordinal = (n: number) => { const t = n % 100; return `${n}${t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`; };
/** Time left: "now", "14m", "2h 22m", "2 days". */
export function untilText(ms: number): string {
  if (ms <= 60_000) return "now";
  const m = Math.round(ms / 60_000); if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  const d = Math.round(h / 24); return `${d} ${d === 1 ? "day" : "days"}`;
}
/** Headline line 1 (handoff Floor §1 and §10). Returns [bold part, rest] pairs. */
export function headline(x: { lines: number; dialer: "running" | "paused" | "kill_switch" | "off"; windowOpen: boolean; opensLabel: string | null }): { bold: string; rest: string } {
  if (x.lines > 0) return { bold: `${x.lines} ${x.lines === 1 ? "line" : "lines"}`, rest: ` ${x.lines === 1 ? "is" : "are"} calling homeowners for Tal.` };
  if (x.dialer !== "running") return { bold: "Nothing", rest: " is being dialed." };
  if (!x.windowOpen) return { bold: "", rest: x.opensLabel ? `Calling opens ${x.opensLabel}.` : "Calling hours are closed." };
  return { bold: "No line", rest: " is calling right now." };
}
