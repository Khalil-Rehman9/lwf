import { z } from "zod";
import { login, issueToken, SESSION_COOKIE } from "@/lib/auth";
import { loginBlocked, loginFailed, loginSucceeded } from "@/lib/rate-limit";
import { json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200), remember: z.boolean().optional() });
/** "Keep me signed in" (default on) keeps the cookie for the token's 12 h; off makes it a browser-session cookie. The JWT expires after 12 h either way. */
const cookie = (value: string, maxAge: number | null) => `${SESSION_COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/${maxAge == null ? "" : `; Max-Age=${maxAge}`}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

export async function POST(req: Request) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid_input" }, 400);
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  // Throttle check and password check run side by side; a blocked attempt still gets 429 whatever the password was.
  const [blocked, s] = await Promise.all([loginBlocked(ip, parsed.data.username), login(parsed.data.username, parsed.data.password)]);
  if (blocked) return json({ error: "too_many_attempts" }, 429);
  if (!s) { await loginFailed(ip, parsed.data.username); return json({ error: "invalid_credentials" }, 401); }
  await loginSucceeded(parsed.data.username);
  const res = json({ ok: true, role: s.role, username: s.username });
  res.headers.append("set-cookie", cookie(await issueToken(s), parsed.data.remember === false ? null : 12 * 3600));
  return res;
}
