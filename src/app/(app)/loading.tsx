/** Shown while a page's data loads (server components stream in). Fixed sizes so nothing jumps when the page arrives. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <div className="h-8 w-56 animate-pulse rounded-md bg-rc-subtle" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((k) => <div key={k} className="h-[88px] animate-pulse rounded-xl border border-rc-border bg-rc-surface" />)}
      </div>
      <div className="h-[420px] animate-pulse rounded-xl border border-rc-border bg-rc-surface" />
    </div>
  );
}
