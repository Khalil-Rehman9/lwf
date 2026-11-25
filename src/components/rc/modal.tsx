"use client";
/** Centered modal driven by the URL (`?panel=<name>`), same rules as UrlDrawer: Esc, backdrop and close button remove the param; focus stays inside. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { closePanelHref, readPanel } from "@/lib/panel-url";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Close handler for content inside a UrlModal (e.g. after a successful submit). */
export function useClosePanel() {
  const router = useRouter(); const path = usePathname(); const params = useSearchParams();
  return useCallback(() => router.replace(closePanelHref(path, params), { scroll: false }), [router, path, params]);
}

export function UrlModal({ panel, title, sub, children, width = 640 }: { panel: string; title: ReactNode; sub?: ReactNode; children: ReactNode; width?: number }) {
  const params = useSearchParams();
  const open = readPanel(params).panel === panel;
  const close = useClosePanel();
  const ref = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)]; if (!items.length) return;
      const a = items[0]; const z = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; (returnTo.current as HTMLElement | null)?.focus?.({ preventScroll: true }); };
  }, [open, close]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-2.5 sm:pt-[88px]">
      <div aria-hidden="true" onClick={close} className="fixed inset-0 animate-[rc-fade_.24s_var(--rc-ease-standard)_both] bg-[var(--rc-backdrop)]" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}
        className="relative flex w-full animate-[rc-pop_.28s_var(--rc-ease-enter)_both] flex-col overflow-hidden rounded-rc-drawer bg-rc-surface shadow-rc-drawer" style={{ maxWidth: width }}>
        <header className="flex items-start gap-3 border-b border-rc-border px-5 py-4">
          <div className="min-w-0 flex-1"><h2 className="m-0 text-[19px] font-semibold leading-tight">{title}</h2>{sub && <p className="m-0 mt-1 text-[13px] text-rc-muted">{sub}</p>}</div>
          <button type="button" onClick={close} aria-label="Close" className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-rc-subtle text-rc-text-2 transition-colors hover:bg-rc-canvas hover:text-rc-text"><X className="size-4" aria-hidden="true" /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}
