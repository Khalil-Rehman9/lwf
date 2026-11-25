import { requirePerm } from "@/lib/auth";
import { floorView } from "@/lib/read-floor";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Floor poll. Superset of the old floorSnapshot payload (header, liveCalls, bookedToday, callbacks, …) plus the redesign blocks. */
export async function GET() {
  try { const s = await requirePerm("view"); return json(await floorView(s)); } catch (e) { return errorResponse(e); }
}
