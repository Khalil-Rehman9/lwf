import { and, gte, lt, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { runDispatch } from "./dispatcher";
import { reconcileStale, backfillCalls } from "./calls";
import { creditCheckIfDue } from "./credits";

export const dispatchJob = () => runDispatch(new Date());
export const reconcileJob = async () => { const now = new Date(); const r = await reconcileStale(now); return { ...r, credits: await creditCheckIfDue(now) }; };
export const backfillJob = () => backfillCalls(new Date());

/** Stub: counts bookings that would get a 24h / 1h reminder. It never writes or sends (SMS reminders are Phase 3), so repeated runs are idempotent. */
export async function remindersJob(now = new Date()) {
  const win = (hours: number) => [new Date(now.getTime() + hours * 3600_000 - 30 * 60_000), new Date(now.getTime() + hours * 3600_000 + 30 * 60_000)] as const;
  const count = async (h: number) => {
    const [a, b] = win(h);
    return (await db.select({ id: schema.booking.id }).from(schema.booking).where(and(gte(schema.booking.startAt, a), lt(schema.booking.startAt, b), inArray(schema.booking.status, ["booked", "confirmed", "moved"])))).length;
  };
  return { due24h: await count(24), due1h: await count(1), sent: 0 };
}
