import { handleTwilioSmsStatus } from "@/lib/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const raw = await req.text(); // exact bytes before any parsing
  const r = await handleTwilioSmsStatus(raw, req.headers.get("x-twilio-signature"));
  return new Response(r.body, { status: r.status, headers: { "content-type": r.contentType ?? "text/plain" } });
}
