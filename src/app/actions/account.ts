"use server";
import { cookies } from "next/headers";
import { changeOwnPassword } from "@/lib/account";
import { InputError } from "@/lib/dispatcher";
import { issueToken, SESSION_COOKIE } from "@/lib/auth";
import { run, type ActionResult } from "./_util";

const raw = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v : undefined; };

export async function changePasswordAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const next = raw(fd, "newPassword");
    if (next !== raw(fd, "confirmPassword")) throw new InputError("The new passwords do not match.");
    await changeOwnPassword(s, raw(fd, "currentPassword"), next);
    // JWTs are stateless: re-issue this caller's cookie; other sessions expire on their own (max 12 h).
    (await cookies()).set(SESSION_COOKIE, await issueToken(s), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 12 * 3600, secure: process.env.NODE_ENV === "production" });
    return { message: "Password changed." };
  }, { revalidate: false });
}
