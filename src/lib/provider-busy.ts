/** Remembers when ElevenLabs/Twilio refused a dial as busy (429 / 5xx), so Floor and Campaigns can warn that the line limit is above what the provider plan allows. */
import { db, schema } from "@/db";
import { getSettings } from "./settings";

const KEEP = 50;
export async function noteProviderBusy(now: Date) {
  const prev = (await getSettings()).providerBusy ?? [];
  const next = [now.toISOString(), ...prev].slice(0, KEEP);
  await db.insert(schema.setting).values({ key: "providerBusy", value: next as never }).onConflictDoUpdate({ target: schema.setting.key, set: { value: next as never, updatedAt: now } });
}
/** Refusals in the last `hours` (default 24) and the newest one. */
export function busySummary(log: string[] | null | undefined, now: Date, hours = 24) {
  const cut = now.getTime() - hours * 3600_000;
  const recent = (log ?? []).filter((t) => { const ms = Date.parse(t); return Number.isFinite(ms) && ms > cut && ms <= now.getTime() + 60_000; });
  return { count: recent.length, last: recent[0] ?? null };
}
