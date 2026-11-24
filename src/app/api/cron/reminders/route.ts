import { bearerOk, json, runCron } from "@/lib/route-utils";
import { remindersJob } from "@/lib/cron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron sends GET with Authorization: Bearer $CRON_SECRET. */
export async function GET(req: Request) {
  if (!bearerOk(req)) return json({ error: "unauthorized" }, 401);
  return runCron("reminders", () => remindersJob() as Promise<Record<string, unknown>>);
}
