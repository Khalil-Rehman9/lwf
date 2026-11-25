"use client";
/** Tal mobile pieces: the URL-driven bottom sheet (?b=<booking id>) and the Call button (reveal is logged; roles without show_numbers see only the masked number). */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Phone, X } from "lucide-react";
import { buttonClass } from "@/components/rc/button";
import { showBookingNumberAction } from "@/app/actions/calendar";

export function BottomSheet({ title, children }: { title: string; children: ReactNode }) {
  const router = useRouter(); const path = usePathname(); const params = useSearchParams();
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => { const q = new URLSearchParams(params); q.delete("b"); router.replace(q.size ? `${path}?${q}` : path, { scroll: false }); }, [router, path, params]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab" || !ref.current) return; // keep focus inside the sheet
      const items = [...ref.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),select,textarea,input,audio')]; if (!items.length) return;
      const a = items[0]; const z = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === ref.current)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const o = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = o; prev?.focus?.({ preventScroll: true }); };
  }, [close]);
  return (
    <div className="fixed inset-0 z-50">
      <div aria-hidden="true" onClick={close} className="absolute inset-0 animate-[rc-fade_.24s_var(--rc-ease-standard)_both] bg-[var(--rc-backdrop)]" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[88vh] max-w-[480px] animate-[rc-sheet-up_.48s_var(--rc-ease-enter)_both] flex-col overflow-y-auto rounded-t-[22px] bg-rc-surface px-[18px] pb-[max(18px,env(safe-area-inset-bottom))] pt-2.5 shadow-rc-drawer outline-none">
        <span aria-hidden="true" className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-rc-border-strong" />
        <div className="flex items-start gap-3">
          <h2 className="m-0 min-w-0 flex-1 text-[22px] font-semibold leading-tight">{title}</h2>
          <button type="button" onClick={close} aria-label="Close" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-rc-canvas text-rc-text hover:bg-rc-tile-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink"><X className="size-4" aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CallButton({ bookingId, masked, allowed }: { bookingId: string; masked: string | null; allowed: boolean }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const label = <><Phone className="!size-4" aria-hidden="true" />Call <span className="rc-num">{masked ?? "—"}</span></>;
  if (!masked) return null;
  if (!allowed) return (
    <div className="flex flex-col gap-1">
      <span aria-disabled="true" className={buttonClass("primary", "md", "h-12 w-full rounded-[12px] text-[15px]")}>{label}</span>
      <span className="text-center text-xs text-rc-muted">Your role cannot see full numbers. Ask an admin or operator to place this call.</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-1">
      <button type="button" disabled={busy} aria-busy={busy} className={buttonClass("primary", "md", "h-12 w-full rounded-[12px] text-[15px]")} onClick={async () => {
        setBusy(true); setErr(null); const fd = new FormData(); fd.set("id", bookingId);
        const r = await showBookingNumberAction(fd); setBusy(false);
        if (r.ok && r.data) window.location.href = `tel:${r.data.phone}`; else if (!r.ok) setErr(r.error);
      }}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}{label}</button>
      <span className="text-center text-xs text-rc-muted">{err ? <span role="alert" className="text-rc-danger-text">{err}</span> : "Opening the number is logged."}</span>
    </div>
  );
}
