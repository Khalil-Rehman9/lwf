import { requirePerm } from "@/lib/auth";
import { healthView } from "@/lib/queries";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin and operator only. Webhook recency, stale calls, 24h errors, last cron runs, alerts. */
export async function GET() {
  try { const s = await requirePerm("health_view"); return json(await healthView(s)); } catch (e) { return errorResponse(e); }
}
