/** Env var that is set and non-blank. An empty or whitespace-only value counts as unset, so `env("X") ?? fallback` falls back as intended. No node imports: safe for middleware. */
export function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}
