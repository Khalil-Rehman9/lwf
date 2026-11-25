import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { env } from "@/lib/env";

const COOKIE = "alex_session";
// These check their own secret or signature inside the handler.
const PUBLIC_PREFIXES = ["/login", "/api/webhooks/", "/api/cron/", "/api/agent-tools/", "/api/auth/login", "/robots.txt", "/favicon.ico"];
export const isPublic = (pathname: string) => PUBLIC_PREFIXES.some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p.endsWith("/") ? p : `${p}/`));

async function valid(token: string | undefined) {
  if (!token) return false;
  const secret = env("AUTH_SECRET") ?? (process.env.NODE_ENV === "production" ? "" : "dev-only-secret-dev-only-secret-00");
  if (!secret) return false; // fail closed
  try { await jwtVerify(token, new TextEncoder().encode(secret)); return true; } catch { return false; }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();
  if (await valid(req.cookies.get(COOKIE)?.value)) {
    // The app layout reads the path to answer 404 for missing detail pages before any loading UI streams.
    const headers = new Headers(req.headers); headers.set("x-pathname", pathname);
    return NextResponse.next({ request: { headers } });
  }
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = req.nextUrl.clone(); url.pathname = "/login"; url.search = ""; url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt).*)"] };
