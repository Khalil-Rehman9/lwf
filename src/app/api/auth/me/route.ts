import { getSession } from "@/lib/auth";
import { json } from "@/lib/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const s = await getSession();
  return s ? json({ username: s.username, role: s.role }) : json({ error: "unauthorized" }, 401);
}
