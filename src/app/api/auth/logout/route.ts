import { SESSION_COOKIE } from "@/lib/auth";
import { json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST() {
  const res = json({ ok: true });
  res.headers.append("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return res;
}
