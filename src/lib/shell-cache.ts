/** Few-second cache for what the app shell shows on every page (sidebar counts, banners, bell). Display only: dialing gates read fresh settings. Cleared after every server action, so the person who just changed something sees it at once; other server instances catch up within the TTL. */
export const SHELL_TTL_MS = 8_000;
const store = new Map<string, { at: number; value: Promise<unknown> }>();

export function cachedShell<T>(key: string, load: () => Promise<T>, nowMs = Date.now()): Promise<T> {
  const hit = store.get(key);
  if (hit && nowMs - hit.at < SHELL_TTL_MS) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: nowMs, value });
  value.catch(() => { if (store.get(key)?.value === value) store.delete(key); }); // an error is never kept
  return value;
}
export const clearShellCache = () => store.clear();
