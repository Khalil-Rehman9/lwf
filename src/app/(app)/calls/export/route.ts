import { getSession } from "@/lib/auth";
import { callsCsv } from "@/lib/queries";
import { ForbiddenError } from "@/lib/rbac";
import { parseCallFilters } from "../filters";

/** CSV with masked numbers, same filters as the table. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const sp = Object.fromEntries(new URL(req.url).searchParams);
    const csv = await callsCsv(s, parseCallFilters(sp).filters);
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="calls.csv"', "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof ForbiddenError ? "forbidden" : "server_error" }, { status: e instanceof ForbiddenError ? 403 : 500 });
  }
}
