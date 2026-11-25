import { env } from "./env";
import { safeEqual } from "./util";
import { ForbiddenError, UnauthorizedError } from "./rbac";
import { InputError } from "./dispatcher";
import { ConflictError } from "./actions-core";
import { ImportError } from "./leads-import";
import { ZodError } from "zod";
import { db, schema } from "@/db";
import { sql as dsql } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { log } from "./util";

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Map known errors to HTTP responses for session-protected route handlers. */
export function errorResponse(e: unknown) {
  if (e instanceof UnauthorizedError) return json({ error: "unauthorized" }, 401);
  if (e instanceof ForbiddenError) return json({ error: "forbidden" }, 403);
  if (e instanceof ConflictError) return json({ error: e.message }, 409);
  if (e instanceof InputError || e instanceof ZodError) return json({ error: e instanceof ZodError ? "invalid_input" : e.message }, 400);
  if (e instanceof ImportError) return json({ error: e.code }, 400);
  log("route.error", { err: (e as Error).message?.slice(0, 100) });
  return json({ error: "server_error" }, 500);
}

/** Bytes with Accept-Ranges and one-range support (206 / 416), so players can seek and iOS Safari will play it. Several ranges at once are not supported and get the whole body. */
export function bytesResponse(bytes: Uint8Array, contentType: string, range: string | null): Response {
  const total = bytes.byteLength; const base = { "content-type": contentType, "cache-control": "private, no-store", "accept-ranges": "bytes" };
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (!m || (m[1] === "" && m[2] === "")) return new Response(bytes as unknown as BodyInit, { headers: { ...base, "content-length": String(total) } });
  const start = m[1] === "" ? Math.max(0, total - Number(m[2])) : Number(m[1]);
  const end = m[1] === "" || m[2] === "" ? total - 1 : Math.min(Number(m[2]), total - 1);
  if (start >= total || start > end) return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${total}` } });
  return new Response(bytes.slice(start, end + 1) as unknown as BodyInit, { status: 206, headers: { ...base, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) } });
}

export const bearerOk = (req: Request) => {
  const secret = env("CRON_SECRET");
  if (!secret) return false; // fail closed
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") && safeEqual(h.slice(7), secret);
};

/** Lease length: longer than the 60 s function limit, so a crashed run frees the job on its own. */
const CRON_LEASE_SECONDS = 90;

/** Atomic lease: one statement, no session state, so it is safe behind Supabase/pgbouncer transaction pooling. */
async function acquireCronLease(name: string, holder: string): Promise<boolean> {
  const rows = await db.execute(dsql`
    insert into cron_lock (name, holder, locked_until) values (${name}, ${holder}, now() + make_interval(secs => ${CRON_LEASE_SECONDS}))
    on conflict (name) do update set holder = excluded.holder, locked_until = excluded.locked_until
      where cron_lock.locked_until < now()
    returning holder`);
  return (rows as unknown as { holder: string }[]).some((r) => r.holder === holder);
}
async function releaseCronLease(name: string, holder: string) {
  await db.execute(dsql`update cron_lock set locked_until = now() where name = ${name} and holder = ${holder}`);
}

/**
 * Run a cron job body under a lease (two overlapping invocations never run the same job twice) and record it in cron_run.
 * Handlers are idempotent on their own as well; the lease only avoids wasted and racing work.
 */
export async function runCron<T extends Record<string, unknown>>(name: string, fn: () => Promise<T>) {
  const holder = crypto.randomUUID();
  if (!(await acquireCronLease(name, holder))) return json({ ok: true, skipped: "already_running" });
  try {
    const [run] = await db.insert(schema.cronRun).values({ name }).returning({ id: schema.cronRun.id });
    try {
      const counts = await fn();
      await db.update(schema.cronRun).set({ finishedAt: new Date(), ok: true, counts }).where(eq(schema.cronRun.id, run.id));
      return json({ ok: true, ...counts });
    } catch (e) {
      await db.update(schema.cronRun).set({ finishedAt: new Date(), ok: false, error: (e as Error).message.slice(0, 200) }).where(eq(schema.cronRun.id, run.id));
      log("cron.error", { name, err: (e as Error).message.slice(0, 100) });
      return json({ ok: false, error: "failed" }, 500);
    }
  } finally { await releaseCronLease(name, holder); }
}
