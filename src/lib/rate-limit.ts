import { and, eq, gt, inArray, lt, sql as dsql, count } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * DB-backed sliding-window throttle (serverless-safe: every instance sees the same rows).
 * Only failures are recorded; a success clears the key, so a legitimate user is never locked out by their own good logins.
 */
export async function isRateLimited(key: string, max: number, windowMs: number, now = new Date()): Promise<boolean> {
  const cutoff = new Date(now.getTime() - windowMs);
  const [r] = await db.select({ n: count() }).from(schema.rateLimit).where(and(eq(schema.rateLimit.key, key), gt(schema.rateLimit.at, cutoff)));
  return r.n >= max;
}
export async function recordFailure(key: string, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(dsql`select pg_advisory_xact_lock(hashtext(${"rl:" + key}))`);
    await tx.insert(schema.rateLimit).values({ key, at: now });
    if (Math.random() < 0.02) await tx.delete(schema.rateLimit).where(lt(schema.rateLimit.at, new Date(now.getTime() - 24 * 3600_000))); // housekeeping
  });
}
export async function clearFailures(key: string): Promise<void> {
  await db.delete(schema.rateLimit).where(eq(schema.rateLimit.key, key));
}
export const LOGIN_LIMITS = { perUser: { max: 5, windowMs: 15 * 60_000 }, perIp: { max: 20, windowMs: 15 * 60_000 } } as const;

/** Login throttle used by the login route. Returns true when the attempt must be refused (429). One query for both keys (fewer DB round trips on a cold serverless call). */
export async function loginBlocked(ip: string, username: string, now = new Date()): Promise<boolean> {
  const u = `login:user:${username.trim().toLowerCase()}`; const i = `login:ip:${ip}`;
  const since = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const [r] = await db.select({
    user: dsql<number>`count(*) filter (where ${schema.rateLimit.key} = ${u} and ${schema.rateLimit.at} > ${since(LOGIN_LIMITS.perUser.windowMs)}::timestamptz)::int`,
    ip: dsql<number>`count(*) filter (where ${schema.rateLimit.key} = ${i} and ${schema.rateLimit.at} > ${since(LOGIN_LIMITS.perIp.windowMs)}::timestamptz)::int`,
  }).from(schema.rateLimit).where(inArray(schema.rateLimit.key, [u, i]));
  return r.user >= LOGIN_LIMITS.perUser.max || r.ip >= LOGIN_LIMITS.perIp.max;
}
/** Records one failed login for the user and the IP in a single insert (no transaction or lock needed for an append). */
export async function loginFailed(ip: string, username: string, now = new Date()) {
  const u = username.trim().toLowerCase();
  await db.insert(schema.rateLimit).values([{ key: `login:user:${u}`, at: now }, { key: `login:ip:${ip}`, at: now }]);
  if (Math.random() < 0.02) await db.delete(schema.rateLimit).where(lt(schema.rateLimit.at, new Date(now.getTime() - 24 * 3600_000))); // housekeeping
}
export async function loginSucceeded(username: string) { await clearFailures(`login:user:${username.trim().toLowerCase()}`); }
