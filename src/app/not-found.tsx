import Link from "next/link";
/** 404 outside and inside the app: plain words and a way back. */
export default function NotFound() {
  return (
    <main className="grid min-h-[60vh] place-items-center p-6">
      <div className="max-w-sm text-center">
        <p className="font-mono text-xs uppercase tracking-wide text-rc-muted">404</p>
        <h1 className="mt-2 text-lg font-semibold">We couldn&apos;t find that page</h1>
        <p className="mt-1 text-sm text-rc-muted">The link may be old, or the record was removed.</p>
        <Link href="/" className="mt-4 inline-flex h-9 items-center rounded-lg bg-rc-ink px-4 text-sm font-medium text-rc-on-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2">Go to Floor</Link>
      </div>
    </main>
  );
}
