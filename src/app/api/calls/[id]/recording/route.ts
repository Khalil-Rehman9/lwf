import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm } from "@/lib/auth";
import { getEleven } from "@/lib/elevenlabs";
import { errorResponse, json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Streams the recording through the app so the provider key and URL never reach the browser. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePerm("recordings");
    const { id } = await ctx.params;
    const [c] = await db.select({ conv: schema.call.elevenConversationId }).from(schema.call).where(eq(schema.call.id, id));
    if (!c?.conv) return json({ error: "not_found" }, 404);
    const a = await getEleven().getAudio(c.conv);
    if (!a) return json({ error: "no_recording" }, 404);
    return new Response(a.bytes as unknown as BodyInit, { headers: { "content-type": a.contentType, "cache-control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
