import { db, schema } from "@/db";
import { getSettings, type Settings } from "./settings";
import { getEleven, type ElevenCredits } from "./elevenlabs";
import { fmtPT } from "./time";
import { log } from "./util";
import { guard } from "./actions-core";
import type { Session } from "./auth";

export type CreditRecord = NonNullable<Settings["elevenCredits"]>;
export type CreditState = "ok" | "warn" | "critical" | "unknown";
export const CREDITS_EXHAUSTED_TEXT = "ElevenLabs credits are used up. Top up in your ElevenLabs account, then try again.";
const WARN_AT = 0.8; const CHECK_EVERY_MS = 15 * 60_000; const RECHECK_WHEN_OUT_MS = 60_000;
/** A refused dial counts as "out of credits" for this long unless a newer read says otherwise (keys that cannot read the plan never clear it any other way). */
const REFUSAL_TTL_MS = 60 * 60_000; const FRESH_READ_MS = 60 * 60_000;

const save = (rec: CreditRecord) => db.insert(schema.setting).values({ key: "elevenCredits", value: rec as never }).onConflictDoUpdate({ target: schema.setting.key, set: { value: rec as never, updatedAt: new Date() } });
const blank = (): CreditRecord => ({ used: 0, limit: 0, resetUnix: null, checkedAt: "", exhaustedAt: null });
const hasRead = (r: CreditRecord | null): r is CreditRecord => !!r && r.limit > 0 && r.checkedAt !== "";
const readOut = (r: CreditRecord) => r.limit > 0 && r.used >= r.limit;

export function creditState(r: CreditRecord | null | undefined, now: Date): CreditState {
  if (!r) return "unknown";
  const readFresh = r.limit > 0 && now.getTime() - new Date(r.checkedAt).getTime() < FRESH_READ_MS;
  if (readFresh) { if (readOut(r)) return "critical"; if (r.used / r.limit >= WARN_AT) return "warn"; }
  const refused = r.exhaustedAt ? new Date(r.exhaustedAt) : null;
  if (refused && now.getTime() - refused.getTime() < REFUSAL_TTL_MS && !(readFresh && new Date(r.checkedAt) > refused && !readOut(r))) return "critical";
  return readFresh ? "ok" : "unknown";
}
/** True only when a recent read of the plan shows zero credits left: stops dialing before a call is even tried. A refused dial alone does not block (the next try may succeed after a top-up). */
export const creditsBlockDialing = (s: Pick<Settings, "elevenCredits">, now: Date) => !!s.elevenCredits && s.elevenCredits.limit > 0 && now.getTime() - new Date(s.elevenCredits.checkedAt).getTime() < FRESH_READ_MS && readOut(s.elevenCredits);

/** Shape for Health and the banners. Never carries a key. */
export function creditView(r: CreditRecord | null | undefined, now: Date) {
  const state = creditState(r, now);
  const read = hasRead(r ?? null) ? r! : null;
  return {
    state, used: read?.used ?? null, limit: read?.limit ?? null, pct: read ? Math.round((read.used / read.limit) * 100) : null,
    resetPT: read?.resetUnix ? fmtPT(new Date(read.resetUnix * 1000), "MMM d") : null, checkedAt: read?.checkedAt || null, refusedAt: r?.exhaustedAt ?? null,
  };
}

/** Read the plan once (read-only) and cache it. An unreadable answer keeps the old numbers and never raises an alarm by itself. */
export async function runCreditCheck(now = new Date()): Promise<CreditState> {
  const prev = (await getSettings()).elevenCredits;
  let read: ElevenCredits | null = null;
  try { read = await getEleven().getCredits(); } catch (e) { log("credits.check_failed", { err: (e as Error).message.slice(0, 60) }); }
  if (!read) return creditState(prev, now);
  const rec: CreditRecord = { used: read.used, limit: read.limit, resetUnix: read.resetUnix, checkedAt: now.toISOString(), exhaustedAt: prev?.exhaustedAt ?? null, tier: read.tier ?? prev?.tier ?? null };
  if (!readOut(rec)) rec.exhaustedAt = null; // credits are back: a topped-up plan clears the refusal
  await save(rec);
  return creditState(rec, now);
}
/** Health "Run checks now": same read as the cron, for roles that can see Health. */
export async function runChecksNow(s: Session, now = new Date()) { guard(s, "health_view"); return runCreditCheck(now); }
/** Run from the reconcile cron: every 15 minutes, every minute while credits are out so a top-up is noticed fast. */
export async function creditCheckIfDue(now = new Date()): Promise<CreditState> {
  const prev = (await getSettings()).elevenCredits;
  const age = prev?.checkedAt ? now.getTime() - new Date(prev.checkedAt).getTime() : Infinity;
  if (age < (creditState(prev, now) === "critical" ? RECHECK_WHEN_OUT_MS : CHECK_EVERY_MS)) return creditState(prev, now);
  return runCreditCheck(now);
}
/** A dial was refused for credits: remember it (the banner and Health show it) without needing the plan to be readable. */
export async function noteCreditsRefused(now = new Date()) {
  const prev = (await getSettings()).elevenCredits ?? blank();
  await save({ ...prev, exhaustedAt: now.toISOString() });
  log("credits.refused", {});
}
