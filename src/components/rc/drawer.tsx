"use client";
/** Drawer driven by the URL (`?panel=<name>&id=<id>`): links open it, Back/Esc/backdrop/close button remove the params. Server pages decide what goes inside. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { closePanelHref, readPanel } from "@/lib/panel-url";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function UrlDrawer({ panel, title, eyebrow, actions, footer, children, width = "var(--rc-drawer)" }: {
  /** Panel name this drawer answers to. It renders only while `?panel=` equals it. */
  panel: string; title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; footer?: ReactNode; children: ReactNode; width?: string;
}) {
  const router = useRouter(); const path = usePathname(); const params = useSearchParams();
  const open = readPanel(params).panel === panel;
  const ref = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);
  const close = useCallback(() => router.replace(closePanelHref(path, params), { scroll: false }), [router, path, params]);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    const first = ref.current?.querySelector<HTMLElement>(FOCUSABLE); first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab" || !ref.current) return; // keep focus inside the dialog
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)]; if (!items.length) return;
      const a = items[0]; const z = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; (returnTo.current as HTMLElement | null)?.focus?.({ preventScroll: true }); };
  }, [open, close]);

  // Portal to <body>: the page-rise animation on the page wrapper creates a containing block, which would trap `fixed` inside the main panel.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div aria-hidden="true" onClick={close} className="absolute inset-0 animate-[rc-fade_.24s_var(--rc-ease-standard)_both] bg-[var(--rc-backdrop)]" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}
        className="absolute bottom-2 right-2 top-2 flex max-w-[calc(100vw-16px)] animate-[rc-drawer-in_.32s_var(--rc-ease-enter)_both] flex-col overflow-hidden rounded-rc-drawer bg-rc-surface shadow-rc-drawer"
        style={{ width }}>
        <header className="flex items-start gap-3 border-b border-rc-border px-5 py-4">
          <div className="min-w-0 flex-1">
            {eyebrow && <div className="rc-label mb-1">{eyebrow}</div>}
            <h2 className="m-0 text-[17px] font-semibold leading-tight">{title}</h2>
          </div>
          {actions}
          <button type="button" onClick={close} aria-label="Close" className="flex size-8 shrink-0 items-center justify-center rounded-rc-control text-rc-text-2 transition-colors hover:bg-rc-canvas hover:text-rc-text"><X className="size-4" aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-rc-border px-5 py-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
