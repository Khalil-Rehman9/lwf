import { getSession } from "@/lib/auth";
import { dncCsv } from "@/lib/read-dnc";
import { ForbiddenError } from "@/lib/rbac";

/** Do not call CSV (masked numbers), same filters as the table. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const sp = new URL(req.url).searchParams;
    const csv = await dncCsv(s, { q: sp.get("q") ?? undefined, reason: sp.get("reason") ?? undefined });
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="do-not-call.csv"', "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof ForbiddenError ? "forbidden" : "server_error" }, { status: e instanceof ForbiddenError ? 403 : 500 });
  }
}
