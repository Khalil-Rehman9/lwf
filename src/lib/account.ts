import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { hashPassword, type Session } from "./auth";
import { audit } from "./audit";
import { InputError } from "./dispatcher";
import { UnauthorizedError } from "./rbac";
import { clearFailures, isRateLimited, recordFailure } from "./rate-limit";

import { PASSWORD_MAX, PASSWORD_MIN } from "./password-rules";
export { PASSWORD_MAX, PASSWORD_MIN };
export const PASSWORD_LIMIT = { max: 5, windowMs: 15 * 60_000 } as const;
const limitKey = (userId: string) => `pwchange:user:${userId}`;

/** Self-service password change. Only failed current-password checks count towards the lockout; a success clears it. */
export async function changeOwnPassword(session: Session | null | undefined, currentPassword: unknown, newPassword: unknown, now = new Date()): Promise<void> {
  if (!session?.userId) throw new UnauthorizedError();
  if (typeof currentPassword !== "string" || typeof newPassword !== "string") throw new InputError("Enter your current and new password.");
  const key = limitKey(session.userId);
  if (await isRateLimited(key, PASSWORD_LIMIT.max, PASSWORD_LIMIT.windowMs, now)) throw new InputError("Too many attempts, try again later.");
  const [u] = await db.select().from(schema.user).where(eq(schema.user.id, session.userId)).limit(1);
  if (!u) throw new UnauthorizedError();
  const ok = currentPassword.length > 0 && currentPassword.length <= 1024 && (await argon2.verify(u.passwordHash, currentPassword).catch(() => false));
  if (!ok) { await recordFailure(key, now); throw new InputError("Current password is incorrect."); }
  if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) throw new InputError(`New password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  if (newPassword.trim().length === 0) throw new InputError("New password cannot be blank.");
  if (newPassword === currentPassword) throw new InputError("New password must differ from the current one.");
  if (newPassword.trim().toLowerCase() === u.username.toLowerCase()) throw new InputError("New password must not be your username.");
  const hash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.update(schema.user).set({ passwordHash: hash }).where(eq(schema.user.id, u.id));
    await audit(u.username, "user.password_change", `user:${u.username}`, null, { note: "password changed by the user" }, tx);
  });
  await clearFailures(key);
}
