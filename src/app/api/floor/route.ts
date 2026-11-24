import { requirePerm } from "@/lib/auth";
import { floorSnapshot } from "@/lib/queries";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try { const s = await requirePerm("view"); return json(await floorSnapshot(s)); } catch (e) { return errorResponse(e); }
}
