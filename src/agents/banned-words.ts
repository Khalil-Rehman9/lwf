/** Phrases Reconnect must never say (promissory, pressure or misleading language). Checked on every transcript by qa.ts. Prompts must not contain them. */
export const BANNED_WORDS = [
  "guarantee", "guaranteed", "guarantees", "guaranteeing", "no risks", "risk-free", "risk free", "no risk", "lowest rate", "best rate", "lowest rates", "pre-approved", "preapproved",
  "act now", "limited time", "free money", "once in a lifetime", "final notice", "you've been selected", "you have been selected", "you qualify", "approved today",
] as const;
export function findBannedWord(text: string): string | null {
  const t = text.toLowerCase();
  for (const w of BANNED_WORDS) {
    const re = new RegExp(`(^|[^a-z])${w.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}([^a-z]|$)`, "i");
    if (re.test(t)) return w;
  }
  return null;
}
