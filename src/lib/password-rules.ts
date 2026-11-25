/** Password rules shown live on Account (pure; safe in the browser). The server (changeOwnPassword) enforces the same limits. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export type PasswordRule = { key: "length" | "differs" | "not_username" | "match"; label: string; ok: boolean };
export function passwordRules(current: string, next: string, confirm: string, username: string): PasswordRule[] {
  return [
    { key: "length", label: `${PASSWORD_MIN} to ${PASSWORD_MAX} characters`, ok: next.length >= PASSWORD_MIN && next.length <= PASSWORD_MAX },
    { key: "differs", label: "Different from your current password", ok: next.length > 0 && next !== current },
    { key: "not_username", label: "Different from your username", ok: next.length > 0 && next.trim().toLowerCase() !== username.toLowerCase() },
    { key: "match", label: "Both new entries match", ok: next.length > 0 && next === confirm },
  ];
}
/** 0–4 strength score: length steps plus character variety. A hint only; it never blocks a valid password. */
export function passwordStrength(pw: string): 0 | 1 | 2 | 3 | 4 {
  if (!pw) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  let score = pw.length >= PASSWORD_MIN ? 1 : 0;
  if (pw.length >= 16) score++;
  if (kinds >= 2) score++;
  if (kinds >= 3 || pw.length >= 24) score++;
  if (/^(.)\1+$/.test(pw)) score = Math.min(score, 1);
  return Math.min(4, score) as 0 | 1 | 2 | 3 | 4;
}
export const STRENGTH_LABEL = ["Too short", "Weak", "Fair", "Good", "Strong"] as const;
