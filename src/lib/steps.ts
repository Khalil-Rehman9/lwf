/** Script progress for a call: how far the agent got (0 Opener … 4 Booked) and when each step happened. Pure; read models feed it tool_call rows + transcript. */
export const STEP_KEYS = ["opener", "permission", "number", "text", "booked"] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export const STEP_LABELS: Record<StepKey, string> = { opener: "Opener", permission: "Permission to text", number: "Number captured", text: "Text sent", booked: "Booked with Tal" };
/** Short labels for stepper captions and player markers. */
export const STEP_SHORT: Record<StepKey, string> = { opener: "Opener", permission: "Permission", number: "Number", text: "Text sent", booked: "Booked" };

export type StepTool = { name: string; result: unknown; at: Date | string };
export type StepTurn = { role: string; message: string; timeInCallSecs?: number };
export type StepCall = { status: string; outcome?: string | null; answeredAt?: Date | null; durationSec?: number | null };

/** A tool only advances progress when it succeeded; a text that was only logged (SMS off) does not count as sent. */
export function succeededTools(tools: StepTool[]): Set<string> {
  const ok = new Set<string>();
  for (const t of tools) {
    const r = (t.result ?? null) as { ok?: boolean; textSent?: boolean } | null;
    if (r?.ok !== true) continue;
    if (t.name === "send_sms_summary" && r.textSent === false) continue;
    ok.add(t.name);
  }
  return ok;
}

const ASK_TEXT_RE = /\b(text you|send you|shoot you|text (it|that|a)|two-line|summary)\b/i;
const YES_RE = /^\s*(yes|yeah|yep|yup|sure|ok(ay)?|of course|absolutely|go ahead|please|that'?s fine|sounds good|fine)\b/i;

/** First homeowner "yes" right after the agent asked to text. Heuristic: the transcript has no explicit permission event. */
export function permissionTurn(transcript: StepTurn[]): StepTurn | null {
  for (let i = 1; i < transcript.length; i++) {
    const prev = transcript[i - 1]; const t = transcript[i];
    if (t.role === "user" && prev.role === "agent" && ASK_TEXT_RE.test(prev.message) && YES_RE.test(t.message)) return t;
  }
  return null;
}

/**
 * Furthest script step: -1 never connected, 0 Opener, 1 Permission, 2 Number, 3 Text sent, 4 Booked.
 * Live calls (no transcript yet) count Permission after 15 s of talk, like the Floor always did.
 */
export function furthestStep(c: StepCall, tools: StepTool[], transcript: StepTurn[] = [], liveElapsedSec = 0): number {
  const ok = succeededTools(tools);
  if (ok.has("book_appointment") || c.outcome === "booked") return 4;
  if (ok.has("send_sms_summary") || c.outcome === "text_sent") return 3;
  if (ok.has("capture_mobile_number")) return 2;
  if (c.status !== "ended") {
    if (c.status === "in_progress") return liveElapsedSec > 15 ? 1 : 0;
    return 0;
  }
  const talked = !!c.answeredAt || transcript.some((t) => t.role === "user");
  if (!talked) return -1;
  return permissionTurn(transcript) ? 1 : 0;
}

export type StepTime = { key: StepKey; label: string; atSec: number; estimated: boolean };
const firstAt = (tools: StepTool[], name: string, ok: Set<string>) => {
  if (!ok.has(name)) return null;
  const hits = tools.filter((t) => t.name === name).map((t) => new Date(t.at).getTime()).sort((a, b) => a - b);
  return hits[0] ?? null;
};

/** Seconds into the call for each reached step (player markers). Opener = 0; Number/Text/Booked from tool time minus answeredAt; Permission is estimated from the transcript. */
export function stepTimes(c: StepCall, tools: StepTool[], transcript: StepTurn[] = []): StepTime[] {
  const reach = furthestStep(c, tools, transcript);
  if (reach < 0) return [];
  const ok = succeededTools(tools);
  const start = c.answeredAt ? new Date(c.answeredAt).getTime() : null;
  const max = c.durationSec ?? Number.POSITIVE_INFINITY;
  const clamp = (s: number) => Math.max(0, Math.min(max, Math.round(s)));
  const rel = (ms: number | null) => (ms == null || start == null ? null : clamp((ms - start) / 1000));
  const out: StepTime[] = [{ key: "opener", label: STEP_SHORT.opener, atSec: 0, estimated: false }];
  const numberAt = rel(firstAt(tools, "capture_mobile_number", ok));
  if (reach >= 1) {
    const yes = permissionTurn(transcript);
    let at = yes?.timeInCallSecs ?? null;
    if (at == null && numberAt != null) at = Math.max(0, numberAt - 10);
    if (at != null && (numberAt == null || at <= numberAt)) out.push({ key: "permission", label: STEP_SHORT.permission, atSec: clamp(at), estimated: true });
  }
  const rest: [StepKey, string][] = [["number", "capture_mobile_number"], ["text", "send_sms_summary"], ["booked", "book_appointment"]];
  for (const [key, tool] of rest) {
    const at = key === "number" ? numberAt : rel(firstAt(tools, tool, ok));
    if (at != null) out.push({ key, label: STEP_SHORT[key], atSec: at, estimated: false });
  }
  return out;
}
