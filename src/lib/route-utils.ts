import { safeEqual } from "./util";
import { ForbiddenError, UnauthorizedError } from "./rbac";
import { InputError } from "./dispatcher";
import { ConflictError } from "./actions-core";
import { ImportError } from "./leads-import";
import { ZodError } from "zod";
import { sql, db, schema } from "@/db";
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

export const bearerOk = (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") && safeEqual(h.slice(7), secret);
};

/**
 * Run a cron job body under a session advisory lock (two overlapping invocations never run the same job twice) and record it in cron_run.
 * Handlers are idempotent on their own as well; the lock only avoids wasted and racing work.
 */
export async function runCron<T extends Record<string, unknown>>(name: string, fn: () => Promise<T>) {
  const conn = await sql.reserve();
  try {
    const [lock] = await conn`select pg_try_advisory_lock(hashtext(${"cron:" + name})) as ok`;
    if (!lock.ok) return json({ ok: true, skipped: "already_running" });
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
    } finally { await conn`select pg_advisory_unlock(hashtext(${"cron:" + name}))`; }
  } finally { conn.release(); }
}
