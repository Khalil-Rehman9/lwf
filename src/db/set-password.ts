import { eq } from "drizzle-orm";
import { db, sql, schema } from "./index";
import { hashPassword } from "../lib/auth";
import { audit } from "../lib/audit";

/**
 * Set the login password of one app user.
 *   TARGET_USER=operator NEWPW='...' DATABASE_URL=... pnpm users:set-password
 * The password is only read from the environment (never from argv) so it stays out of the process list and out of shell history
 * when entered with `read -s`. It is hashed with argon2 before it is stored; the audit row never contains it.
 */
const MIN_LENGTH = 12;
async function main() {
  const username = process.env.TARGET_USER?.trim().toLowerCase();
  const pw = process.env.NEWPW ?? "";
  if (!username) throw new Error("TARGET_USER is required (admin, operator or tal)");
  if (pw.length < MIN_LENGTH) throw new Error(`NEWPW must be at least ${MIN_LENGTH} characters`);
  const [u] = await db.select({ id: schema.user.id, role: schema.user.role }).from(schema.user).where(eq(schema.user.username, username)).limit(1);
  if (!u) throw new Error(`No user named "${username}"`);
  await db.transaction(async (tx) => {
    await tx.update(schema.user).set({ passwordHash: await hashPassword(pw) }).where(eq(schema.user.id, u.id));
    await audit("ops-script", "user.password_change", `user:${username}`, null, { note: "password changed by operator script; value not stored" }, tx);
  });
  console.log(`password updated for ${username} (${u.role})`);
  await sql.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
