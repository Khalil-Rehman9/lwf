import Link from "next/link";
import type { ReactNode } from "react";
import { X } from "lucide-react";

/** Sticky side panel next to a table (Calls, Leads, Floor). Goes full width and static under 900px. `closeHref` adds a close link (URL-driven panels). */
export function SidePanel({ label, children, closeHref, className = "" }: { label: string; children: ReactNode; closeHref?: string; className?: string }) {
  return (
    <aside aria-label={label} className={`relative flex min-h-0 w-full min-w-0 shrink-0 animate-[rc-rise_.35s_var(--rc-ease-enter)_both] flex-col gap-3.5 rounded-rc-panel border border-rc-border bg-rc-surface p-4 min-[900px]:sticky min-[900px]:top-3 min-[900px]:w-[clamp(var(--rc-side-panel-min),28vw,var(--rc-side-panel-max))] ${className}`}>
      {closeHref && <Link href={closeHref} scroll={false} aria-label="Close panel" className="absolute right-2.5 top-2.5 flex size-7 items-center justify-center rounded-rc-control text-rc-text-2 hover:bg-rc-canvas hover:text-rc-text"><X className="size-4" aria-hidden="true" /></Link>}
      {children}
    </aside>
  );
}
/** Table + side panel layout: table grows, panel wraps under it on narrow screens. */
export const WithSidePanel = ({ children }: { children: ReactNode }) => <div className="flex flex-col items-start gap-4 min-[900px]:flex-row">{children}</div>;

/** Muted info box (summaries). */
export const InfoBox = ({ children }: { children: ReactNode }) => <div className="rounded-[10px] bg-rc-subtle px-3 py-2.5 text-[13px] leading-normal text-rc-text-2">{children}</div>;
/** Section inside a panel or drawer: mono label + content. */
export const PanelSection = ({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) => (
  <section className="flex flex-col gap-2"><div className="flex items-center justify-between gap-2"><h3 className="rc-label m-0 font-normal">{label}</h3>{aside}</div>{children}</section>
);
/** Key/value list for drawers. */
export function KeyValues({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="m-0 divide-y divide-rc-border-soft rounded-[10px] border border-rc-border-soft text-[13px]">
      {items.map(([k, v], i) => <div key={i} className="flex items-baseline justify-between gap-3 px-3 py-2"><dt className="text-rc-muted">{k}</dt><dd className="m-0 text-right">{v ?? "—"}</dd></div>)}
    </dl>
  );
}
/** Card shell used across pages (white, 1px border, 12px radius, no shadow). */
export function Section({ title, aside, children, label, padded = true, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; label?: string; padded?: boolean; className?: string }) {
  return (
    <section aria-label={label} className={`min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface ${className}`}>
      {(title || aside) && <header className="flex flex-wrap items-center gap-2.5 border-b border-rc-border px-4 py-3"><h2 className="m-0 flex-1 text-base font-semibold">{title}</h2>{aside}</header>}
      <div className={padded ? "p-4" : ""}>{children}</div>
    </section>
  );
}
