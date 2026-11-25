import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getSession, type Session } from "@/lib/auth";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac";
import { ConflictError } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { clearShellCache } from "@/lib/shell-cache";
import type { ActionResult } from "@/components/action-types";

export type { ActionResult };
type Done<T> = { message?: string; data?: T } | void;

/** Server-action wrapper: session lookup, friendly errors, revalidate. The permission check itself lives in actions-core (server authority). */
export async function run<T = unknown>(fn: (s: Session) => Promise<Done<T>>, opts: { exposeMessage?: boolean; revalidate?: boolean } = {}): Promise<ActionResult<T>> {
  try {
    const s = await getSession();
    if (!s) return { ok: false, error: "Your session expired. Sign in again." };
    let r: Done<T>;
    try { r = await fn(s); } finally { clearShellCache(); }
    if (opts.revalidate !== false) revalidatePath("/", "layout");
    return { ok: true, message: r?.message, data: r?.data };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, error: "Your role does not allow that action." };
    if (e instanceof UnauthorizedError) return { ok: false, error: "Your session expired. Sign in again." };
    if (e instanceof ConflictError || e instanceof InputError) return { ok: false, error: e.message };
    if (e instanceof ZodError) return { ok: false, error: `Invalid input: ${e.issues[0]?.path.join(".") || "value"} ${e.issues[0]?.message ?? ""}`.trim() };
    if (opts.exposeMessage && e instanceof Error) return { ok: false, error: e.message };
    return { ok: false, error: "Something went wrong. Try again, and tell an admin if it keeps happening." };
  }
}
export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "true";
export const variantOf = (f: FormData): "A" | "B" => (str(f, "variant") === "B" ? "B" : "A");
export const numOrUndef = (f: FormData, k: string) => { const v = str(f, k); return v === "" ? undefined : Number(v); };
