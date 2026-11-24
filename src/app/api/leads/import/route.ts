import { requirePerm } from "@/lib/auth";
import { previewImport, commitImport, getRejectedCsv, MAX_BYTES, type Mapping } from "@/lib/leads-import";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** multipart: file, mode=preview|commit, mapping (optional JSON). */
export async function POST(req: Request) {
  try {
    const s = await requirePerm("leads_manage");
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES + 100_000) return json({ error: "file_too_large" }, 413);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "file_required" }, 400);
    const mode = form.get("mode") === "commit" ? "commit" : "preview";
    let mapping: Mapping | undefined;
    const m = form.get("mapping");
    if (typeof m === "string" && m) { try { mapping = JSON.parse(m) as Mapping; } catch { return json({ error: "bad_mapping" }, 400); } }
    const buf = Buffer.from(await file.arrayBuffer());
    return json(mode === "commit" ? await commitImport(s, buf, file.name, mapping) : await previewImport(s, buf, file.name, mapping));
  } catch (e) { return errorResponse(e); }
}

/** GET ?batch=<id> downloads the rejected rows CSV. */
export async function GET(req: Request) {
  try {
    const s = await requirePerm("leads_manage");
    const id = new URL(req.url).searchParams.get("batch");
    if (!id) return json({ error: "batch_required" }, 400);
    const csv = await getRejectedCsv(s, id);
    if (csv == null) return json({ error: "not_found" }, 404);
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="rejected-${id.slice(0, 8)}.csv"`, "cache-control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
