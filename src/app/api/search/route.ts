import { requirePerm } from "@/lib/auth";
import { quickSearch } from "@/lib/quick-search";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Quick search (Ctrl+K). Any signed-in role; the text is capped and results hold masked numbers only. */
export async function GET(req: Request) {
  try { const s = await requirePerm("view"); return json({ hits: await quickSearch(s, new URL(req.url).searchParams.get("q") ?? "") }); } catch (e) { return errorResponse(e); }
}
