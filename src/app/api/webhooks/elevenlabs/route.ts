import { handleElevenLabs } from "@/lib/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const raw = await req.text(); // HMAC is over the exact raw body
  const r = await handleElevenLabs(raw, req.headers.get("elevenlabs-signature"));
  return new Response(r.body, { status: r.status });
}
