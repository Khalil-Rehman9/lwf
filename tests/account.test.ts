import { beforeEach, describe, expect, it } from "vitest";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { hashPassword } from "@/lib/auth";
import { changeOwnPassword } from "@/lib/account";
import { InputError } from "@/lib/dispatcher";
import { UnauthorizedError, type Role } from "@/lib/rbac";
import { isRateLimited } from "@/lib/rate-limit";
import { resetDb } from "./helpers";

const ROLES: Role[] = ["admin", "operator", "viewer"];
const OLD = "old-password-123";
const NEW = "brand-new-password-456";
let users: Record<Role, { userId: string; username: string; role: Role }>;
const hashOf = async (id: string) => (await db.select().from(schema.user).where(eq(schema.user.id, id)))[0].passwordHash;
const msg = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof Error ? e.message : String(e)));

beforeEach(async () => {
  await resetDb();
  const h = await hashPassword(OLD);
  users = {} as typeof users;
  for (const role of ROLES) {
    const [u] = await db.insert(schema.user).values({ username: `${role}-acct`, passwordHash: h, role }).returning();
    users[role] = { userId: u.id, username: u.username, role };
  }
});

describe("changeOwnPassword", () => {
  it("a new password of only spaces (or tabs) is refused as blank and nothing changes", async () => {
    const s = users.operator; const before = await hashOf(s.userId);
    for (const blank of [" ".repeat(15), "\t".repeat(14), " \u00a0 ".repeat(5)]) expect(await msg(changeOwnPassword(s, OLD, blank)), JSON.stringify(blank)).toMatch(/blank/);
    expect(await hashOf(s.userId)).toBe(before);
  });
  it("success: new password verifies, old does not, audit row has no secrets", async () => {
    const s = users.admin;
    await changeOwnPassword(s, OLD, NEW);
    const h = await hashOf(s.userId);
    expect(await argon2.verify(h, NEW)).toBe(true);
    expect(await argon2.verify(h, OLD)).toBe(false);
    const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "user.password_change"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: "admin-acct", entity: "user:admin-acct" });
    const dump = JSON.stringify(rows);
    for (const secret of [OLD, NEW, h, "$argon2"]) expect(dump).not.toContain(secret);
  });
  it("wrong current is generic and leaves the hash unchanged", async () => {
    const before = await hashOf(users.admin.userId);
    expect(await msg(changeOwnPassword(users.admin, "nope-nope-nope-1", NEW))).toBe("Current password is incorrect.");
    expect(await hashOf(users.admin.userId)).toBe(before);
    expect(await db.select().from(schema.auditLog)).toHaveLength(0);
  });
  it("rule violations", async () => {
    const s = users.operator;
    expect(await msg(changeOwnPassword(s, OLD, OLD))).toMatch(/differ/);
    expect(await msg(changeOwnPassword(s, OLD, "short"))).toMatch(/12 to 128/);
    expect(await msg(changeOwnPassword(s, OLD, "x".repeat(129)))).toMatch(/12 to 128/);
    expect(await msg(changeOwnPassword(s, OLD, "x".repeat(128)))).toBe("ok");
  });
  it("equals username is rejected", async () => {
    const [u] = await db.insert(schema.user).values({ username: "a-very-long-username", passwordHash: await hashPassword(OLD), role: "viewer" }).returning();
    await expect(changeOwnPassword({ userId: u.id, username: u.username, role: "viewer" }, OLD, "A-Very-Long-Username")).rejects.toThrow(/username/);
  });
  it("non-string input", async () => {
    for (const bad of [undefined, null, 123, {}, ["a"]]) {
      await expect(changeOwnPassword(users.admin, bad, NEW)).rejects.toBeInstanceOf(InputError);
      await expect(changeOwnPassword(users.admin, OLD, bad)).rejects.toBeInstanceOf(InputError);
    }
  });
  it("unauthenticated or unknown user", async () => {
    await expect(changeOwnPassword(null, OLD, NEW)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(changeOwnPassword(undefined, OLD, NEW)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(changeOwnPassword({ userId: "ghost", username: "ghost", role: "admin" }, OLD, NEW)).rejects.toBeInstanceOf(UnauthorizedError);
  });
  it.each(ROLES)("%s changes only their own password", async (role) => {
    const before = Object.fromEntries(await Promise.all(ROLES.map(async (r) => [r, await hashOf(users[r].userId)])));
    await changeOwnPassword(users[role], OLD, NEW);
    for (const r of ROLES) {
      const h = await hashOf(users[r].userId);
      if (r === role) { expect(h).not.toBe(before[r]); expect(await argon2.verify(h, NEW)).toBe(true); }
      else { expect(h).toBe(before[r]); expect(await argon2.verify(h, OLD)).toBe(true); }
    }
  });
  it("a session cannot target another user: the session id decides", async () => {
    await changeOwnPassword({ ...users.viewer, userId: users.admin.userId }, OLD, NEW); // acts on the session's userId only
    expect(await argon2.verify(await hashOf(users.viewer.userId), OLD)).toBe(true);
  });
  it("5 wrong attempts lock, correct password refused until the window passes, success clears", async () => {
    const t0 = new Date("2026-12-08T19:00:00Z"); const s = users.admin;
    for (let i = 0; i < 5; i++) expect(await msg(changeOwnPassword(s, "wrong-wrong-1", NEW, new Date(t0.getTime() + i * 1000)))).toBe("Current password is incorrect.");
    const soon = new Date(t0.getTime() + 60_000);
    expect(await msg(changeOwnPassword(s, OLD, NEW, soon))).toMatch(/too many attempts/i);
    expect(await argon2.verify(await hashOf(s.userId), OLD)).toBe(true);
    expect(await msg(changeOwnPassword(users.operator, "wrong-wrong-1", NEW, soon))).toBe("Current password is incorrect."); // other users unaffected
    await changeOwnPassword(s, OLD, NEW, new Date(t0.getTime() + 16 * 60_000));
    expect(await isRateLimited(`pwchange:user:${s.userId}`, 1, 3600_000, new Date(t0.getTime() + 17 * 60_000))).toBe(false);
  });
  it("success clears earlier failures", async () => {
    const s = users.viewer; const t = new Date("2026-12-08T19:00:00Z");
    for (let i = 0; i < 4; i++) await msg(changeOwnPassword(s, "wrong-wrong-1", NEW, t));
    await changeOwnPassword(s, OLD, NEW, t);
    for (let i = 0; i < 4; i++) expect(await msg(changeOwnPassword(s, "wrong-wrong-1", "another-new-pass-1", t))).toBe("Current password is incorrect.");
  });
  it("rule violations do not count as failed attempts", async () => {
    const t = new Date("2026-12-08T19:00:00Z");
    for (let i = 0; i < 8; i++) await msg(changeOwnPassword(users.admin, OLD, "short", t));
    expect(await msg(changeOwnPassword(users.admin, OLD, NEW, t))).toBe("ok");
  });
});
