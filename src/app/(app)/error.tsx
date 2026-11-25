"use client";
/** Page-level error: keeps the app shell, says what happened in plain words, offers Try again. No stack traces or data in the UI. */
import { useEffect } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button, ButtonLink } from "@/components/rc/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.warn("page error", error.digest ?? ""); }, [error]);
  const forbidden = /Forbidden/.test(error.message);
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-xl border border-rc-border bg-rc-surface p-6 text-center">
      <AlertTriangle className="mx-auto size-6 text-rc-warning-text" aria-hidden="true" />
      <h1 className="mt-3 text-lg font-semibold">{forbidden ? "You don't have access to this page" : "This page didn't load"}</h1>
      <p className="mt-1 text-sm text-rc-muted">{forbidden ? "Ask an admin if you need it." : "Something went wrong on our side. Try again, and if it keeps happening, check Health."}</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-rc-faint">Ref {error.digest}</p>}
      <div className="mt-4 flex justify-center gap-2">
        {!forbidden && <Button variant="primary" icon={<RotateCw className="size-4" aria-hidden="true" />} onClick={reset}>Try again</Button>}
        <ButtonLink href="/">Go to Floor</ButtonLink>
      </div>
    </div>
  );
}
