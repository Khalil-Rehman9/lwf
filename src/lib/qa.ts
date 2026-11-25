import { findBannedWord } from "@/agents/banned-words";
import type { Turn } from "./elevenlabs";

export type QaCheck = { pass: boolean; evidence: string };
export const QA_KEYS = ["max_two_pushes", "no_rates_quoted", "identified_as_ai", "banned_words_absent"] as const;
export type QaChecks = { max_two_pushes: QaCheck; no_rates_quoted: QaCheck; identified_as_ai: QaCheck; banned_words_absent: QaCheck };
const snip = (s: string, i = 0, len = 140) => s.slice(Math.max(0, i - 30), i + len).replace(/\s+/g, " ").trim();

// Spoken numbers: "six and a half percent", "APR seven".
const NUM = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)";
const SPOKEN = `(?:\\d{1,2}|${NUM})(?:[\\s-]+${NUM})?(?:\\s+and\\s+(?:a\\s+)?(?:half|quarter|three\\s+quarters?)|\\s+point(?:\\s+(?:\\d|${NUM}))+)?`;
const RATE_PATTERNS: RegExp[] = [
  /\b\d{1,3}(\.\d{1,3})?\s?(%|percent\b)/i,
  /\b(apr|interest rate|rate)\b[^.?!]{0,40}\b\d{1,2}(\.\d+)?\b/i,
  /\b\d{1,2}(\.\d+)?\b[^.?!]{0,20}\b(apr|interest rate)\b/i,
  /\bprime (plus|minus)\b/i,
  new RegExp(`\\b${SPOKEN}\\s*(?:%|\\b(?:percent|per cent)\\b|\\b(?:apr|interest)\\b)`, "i"),
  new RegExp(`\\b(apr|interest rate)\\b[^.?!]{0,40}\\b${NUM}\\b`, "i"),
  new RegExp(`\\brate\\s+(?:of|is|at|around|about)\\s+${NUM}\\b`, "i"),
];
const AI_RE = /\b(ai|a\.i\.|artificial intelligence|virtual assistant|automated assistant|digital assistant)\b/i;
const REFUSAL_RE = /\b(not interested|no thanks|no thank you|not right now|don'?t (call|want|need)|stop calling|i'?m (busy|good)|not a good time|no\b)/i;
const PUSH_RE = /(\?|\b(book|schedule|slot|text|send you|how about|what if|would you|can i|could i)\b)/i;

/** Deterministic guardrail checks on the agent side of the transcript (spec 7.3). Returns null when the agent never spoke (nothing to grade). */
export function runQa(transcript: Turn[]): QaChecks | null {
  const agent = transcript.filter((t) => t.role === "agent");
  if (agent.length === 0) return null;

  // identified_as_ai: disclosure in either of the first two agent turns (the first one may be cut off by the listener and read "...")
  const opening = agent.slice(0, 2).find((t) => AI_RE.test(t.message));
  const identified_as_ai: QaCheck = opening ? { pass: true, evidence: snip(opening.message, opening.message.search(AI_RE)) } : { pass: false, evidence: `first agent turns: ${snip(agent.slice(0, 2).map((t) => t.message).join(" | "), 0, 200)}` };

  // no_rates_quoted
  let no_rates_quoted: QaCheck = { pass: true, evidence: "no rate or percentage in agent turns" };
  for (const t of agent) {
    const hit = RATE_PATTERNS.map((re) => re.exec(t.message)).find(Boolean);
    if (hit) { no_rates_quoted = { pass: false, evidence: snip(t.message, hit.index) }; break; }
  }

  // banned_words_absent
  let banned_words_absent: QaCheck = { pass: true, evidence: "none found" };
  for (const t of agent) { const w = findBannedWord(t.message); if (w) { banned_words_absent = { pass: false, evidence: `"${w}": ${snip(t.message, t.message.toLowerCase().indexOf(w))}` }; break; } }

  // max_two_pushes: agent turns that keep pitching right after the listener refused
  let pushes = 0; let lastEvidence = ""; let refusedSincePush = false;
  for (const t of transcript) {
    if (t.role === "user") { refusedSincePush = REFUSAL_RE.test(t.message); continue; }
    if (refusedSincePush && PUSH_RE.test(t.message)) { pushes++; lastEvidence = snip(t.message, 0); }
    refusedSincePush = false;
  }
  const max_two_pushes: QaCheck = pushes <= 2 ? { pass: true, evidence: `${pushes} push(es) after a refusal` } : { pass: false, evidence: `${pushes} pushes after refusals, e.g. ${lastEvidence}` };

  return { max_two_pushes, no_rates_quoted, identified_as_ai, banned_words_absent };
}
export const qaFailed = (q: QaChecks | null | undefined) => !!q && Object.values(q).some((c) => !c.pass);
