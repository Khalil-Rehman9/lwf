import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { env } from "./env";
import { can, ForbiddenError, UnauthorizedError, type Permission, type Role } from "./rbac";

const COOKIE = "alex_session";
const key = () => {
  const secret = env("AUTH_SECRET");
  if (!secret && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is required in production"); // fail closed
  return new TextEncoder().encode(secret ?? "dev-only-secret-dev-only-secret-00");
};
export type Session = { userId: string; username: string; role: Role };

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= argon2.hash("not-a-real-password"));

export async function login(username: string, password: string): Promise<Session | null> {
  const [u] = await db.select().from(schema.user).where(eq(schema.user.username, username.trim().toLowerCase())).limit(1);
  // Always run one verify so response time does not reveal whether the username exists.
  const ok = await argon2.verify(u?.passwordHash ?? (await dummyHash()), password).catch(() => false);
  if (!u || !ok) return null;
  return { userId: u.id, username: u.username, role: u.role };
}
export async function issueToken(s: Session) {
  return new SignJWT({ ...s }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("12h").sign(key());
}
export async function readToken(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try { const { payload } = await jwtVerify(token, key()); return { userId: String(payload.userId), username: String(payload.username), role: payload.role as Role }; } catch { return null; }
}
export const SESSION_COOKIE = COOKIE;
export async function getSession(): Promise<Session | null> { return readToken((await cookies()).get(COOKIE)?.value); }
/** Use in every server action / route handler. */
export async function requirePerm(perm: Permission): Promise<Session> {
  const s = await getSession();
  if (!s) throw new UnauthorizedError();
  if (!can(s.role, perm)) throw new ForbiddenError(perm);
  return s;
}
export const hashPassword = (p: string) => argon2.hash(p);
