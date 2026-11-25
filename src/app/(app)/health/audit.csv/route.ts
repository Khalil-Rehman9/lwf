import { getSession } from "@/lib/auth";
import { auditCsv } from "@/lib/read-monitor";
import { ForbiddenError } from "@/lib/rbac";

/** Audit log CSV (admin only, values masked), optional ?category=. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const csv = await auditCsv(s, { category: new URL(req.url).searchParams.get("category") ?? undefined });
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="audit-log.csv"', "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof ForbiddenError ? "forbidden" : "server_error" }, { status: e instanceof ForbiddenError ? 403 : 500 });
  }
}
