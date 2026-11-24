import { env } from "@/lib/env";
import { runTool } from "@/lib/agent-tools";
import { safeEqual } from "@/lib/util";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ tool: string }> }) {
  const secret = env("AGENT_TOOL_SECRET");
  if (!secret || !safeEqual(req.headers.get("x-agent-tool-secret"), secret)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const { tool } = await ctx.params;
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return Response.json({ ok: false, error: "bad_json" }, { status: 400 }); }
  const r = await runTool(tool, body && typeof body === "object" ? body : {});
  return Response.json(r.body, { status: r.status });
}
