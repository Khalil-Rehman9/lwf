import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = { leads: schema.lead, calls: schema.call, campaigns: schema.campaign } as const;
export type DetailKind = keyof typeof KINDS;

/** Detail URLs (/leads/<id>, /calls/<id>, /campaigns/<id>) split into kind and id; anything else is null. */
export function detailTarget(pathname: string): { kind: DetailKind; id: string } | null {
  const m = /^\/(leads|calls|campaigns)\/([^/]+)\/?$/.exec(pathname);
  if (!m || m[2] === "export") return null;
  let id = m[2]; try { id = decodeURIComponent(id); } catch { /* keep raw; fails the id check */ }
  return { kind: m[1] as DetailKind, id };
}

/** True when the URL is a detail page whose record does not exist. Checked in the layout, before anything streams, so the response status can be 404. A DB error is not "missing". */
export async function isMissingDetail(pathname: string | null): Promise<boolean> {
  const t = pathname ? detailTarget(pathname) : null;
  if (!t) return false;
  if (!UUID.test(t.id)) return true;
  const table = KINDS[t.kind];
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, t.id)).limit(1);
  return !row;
}
