import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import { maskDeep } from "./util";

export type Settings = {
  killSwitch: boolean; mode: "test" | "live"; smsEnabled: boolean; smsReadiness: { tenDlcApproved: boolean };
  testNumbers: string[]; maxConcurrent: number; minutesCapMonth: number; windowStartHour: number; windowEndHour: number;
  callbackNumber: string; infoLink: string; bookingLink: string; cooldownHours: number; staleQueuedMin: number; staleInProgressMin: number;
  /** Floor Pause/Resume: stops the automatic dispatcher only (Call now, Call me still work). DIALER_ENABLED env must also be true. */
  dialerPaused: boolean;
  /** Cached ElevenLabs plan usage and the last dial refused for credits (see lib/credits.ts). Written by the system, never by a person. */
  elevenCredits: { used: number; limit: number; resetUnix: number | null; checkedAt: string; exhaustedAt: string | null; tier?: string | null } | null;
  /** When the provider last refused a dial as busy (HTTP 429 / 5xx), newest first, at most 50. Written by the system (lib/capacity.ts). */
  providerBusy: string[];
};
export const DEFAULTS: Settings = {
  killSwitch: true, mode: "test", smsEnabled: false, smsReadiness: { tenDlcApproved: false }, testNumbers: [],
  maxConcurrent: 3, minutesCapMonth: 600, windowStartHour: 9, windowEndHour: 20, callbackNumber: "", infoLink: "", bookingLink: "",
  cooldownHours: 24, staleQueuedMin: 3, staleInProgressMin: 20, dialerPaused: false, elevenCredits: null, providerBusy: [],
};
export async function getSettings(): Promise<Settings> {
  const rows = await db.select().from(schema.setting);
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out as Settings;
}
export async function setSetting<K extends keyof Settings>(actor: string, key: K, value: Settings[K]) {
  await db.transaction(async (tx) => {
    const [prev] = await tx.select().from(schema.setting).where(eq(schema.setting.key, key));
    await tx.insert(schema.setting).values({ key, value: value as never }).onConflictDoUpdate({ target: schema.setting.key, set: { value: value as never, updatedAt: new Date() } });
    await audit(actor, "setting.update", `setting:${key}`, maskDeep(prev?.value ?? DEFAULTS[key]), maskDeep(value), tx); // phone numbers are masked in the audit trail
  });
}
/** The automatic dialer is on only when the env flag is on and nobody paused it on the Floor. */
export const dialerOn = (s: Pick<Settings, "dialerPaused">) => envFlags().dialerEnabled && s.dialerPaused !== true;
export const envFlags = () => ({ outboundLive: process.env.OUTBOUND_MODE === "live", dialerEnabled: process.env.DIALER_ENABLED === "true", mock: process.env.MOCK_PROVIDERS === "true" });
/** Effective mode: live only when DB mode=live AND env OUTBOUND_MODE=live. */
export const effectiveMode = (s: Settings): "test" | "live" => (s.mode === "live" && envFlags().outboundLive ? "live" : "test");
