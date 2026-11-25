import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";

/** Synthetic 8-bit WAV ("speech-like" bursts, no real recording) so the UI kit player can be tried without touching call data. */
const RATE = 4000; const SECONDS = 106;
let cached: Uint8Array | null = null;
function build(): Uint8Array {
  const n = RATE * SECONDS; const buf = new Uint8Array(44 + n); const v = new DataView(buf.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) {
    const t = i / RATE; const env = Math.max(0, Math.sin(t * 1.7) * Math.sin(t * 0.37 + 1)) ** 2;
    buf[44 + i] = 128 + Math.round(60 * env * Math.sin(2 * Math.PI * (180 + 40 * Math.sin(t)) * t));
  }
  return buf;
}
export async function GET() {
  if (!(await getSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  cached ??= build();
  return new NextResponse(cached as unknown as BodyInit, { headers: { "content-type": "audio/wav", "cache-control": "private, max-age=86400" } });
}
