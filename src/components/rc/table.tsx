import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { buttonClass } from "./button";

/** Bordered, horizontally scrollable table shell. Rows rise in with a 35 ms stagger (first 12), per the motion spec. */
export function DataTable({ children, label, footer, className = "" }: { children: ReactNode; label: string; footer?: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface ${className}`}>
      {/* Focusable so keyboard users can scroll a wide table (WCAG scrollable-region-focusable). */}
      <div tabIndex={0} role="region" aria-label={`${label}, scrollable`} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rc-ink">
        <table aria-label={label} className="w-full border-collapse text-sm [&_tbody_tr]:animate-[rc-rise_.3s_var(--rc-ease-enter)_both] [&_tbody_tr:nth-child(2)]:[animation-delay:35ms] [&_tbody_tr:nth-child(3)]:[animation-delay:70ms] [&_tbody_tr:nth-child(4)]:[animation-delay:105ms] [&_tbody_tr:nth-child(5)]:[animation-delay:140ms] [&_tbody_tr:nth-child(6)]:[animation-delay:175ms] [&_tbody_tr:nth-child(7)]:[animation-delay:210ms] [&_tbody_tr:nth-child(8)]:[animation-delay:245ms] [&_tbody_tr:nth-child(9)]:[animation-delay:280ms] [&_tbody_tr:nth-child(n+10)]:[animation-delay:315ms]">
          {children}
        </table>
      </div>
      {footer}
    </div>
  );
}
export function Th({ children, align = "left", className = "", ...rest }: { align?: "left" | "center" | "right" } & ComponentProps<"th">) {
  return <th scope="col" className={`rc-label whitespace-nowrap border-b border-rc-border bg-rc-subtle px-2.5 py-2.5 font-medium last:pr-4 ${align === "center" ? "text-center" : align === "right" ? "text-right" : "text-left"} ${className}`} {...rest}>{children}</th>;
}
export function Td({ children, mono, align = "left", className = "", ...rest }: { mono?: boolean; align?: "left" | "center" | "right" } & ComponentProps<"td">) {
  return <td className={`border-b border-rc-border-soft px-2.5 py-2.5 align-middle last:pr-4 ${mono ? "rc-num whitespace-nowrap text-[13px]" : ""} ${align === "center" ? "text-center" : align === "right" ? "text-right" : ""} ${className}`} {...rest}>{children}</td>;
}
/**
 * Body row. `selected` draws the ink rail used when a side panel shows this row.
 * Pass `href` to make the whole row open something (side panel via ?panel=…): the first cell holds the real link, the row only extends its hit area.
 */
export function Tr({ children, selected, href, className = "" }: { children: ReactNode; selected?: boolean; href?: string; className?: string }) {
  return (
    <tr aria-selected={selected || undefined} className={`group transition-colors duration-hover hover:bg-rc-row-hover relative has-[details[open]]:z-30 focus-within:z-30 ${href ? "cursor-pointer" : ""} ${selected ? "bg-rc-canvas shadow-[inset_3px_0_0_var(--rc-ink)] hover:bg-rc-canvas" : ""} ${className}`}>
      {children}
    </tr>
  );
}
/** Link that stretches over its whole row (put it in the first cell of a `Tr` with `href`). */
export function RowLink({ href, children, className = "", scroll = false }: { href: string; children: ReactNode; className?: string; scroll?: boolean }) {
  return <Link href={href} scroll={scroll} className={`text-rc-text no-underline after:absolute after:inset-0 after:content-[''] hover:text-rc-text hover:no-underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-rc-ink ${className}`}>{children}</Link>;
}
/** Two-line cell: primary text + muted meta (name + city, time + day). */
export const Stack = ({ top, bottom, mono }: { top: ReactNode; bottom?: ReactNode; mono?: boolean }) => (
  <span className={`block leading-[1.3] ${mono ? "rc-num text-[13px]" : ""}`}><span className={`block ${mono ? "" : "max-w-[220px] truncate font-medium"}`}>{top}</span>{bottom != null && <span className={`block text-rc-muted ${mono ? "text-[11px]" : "text-xs"}`}>{bottom}</span>}</span>
);
/** Empty row spanning the table. */
export const EmptyRow = ({ cols, children }: { cols: number; children: ReactNode }) => (
  <tr><td colSpan={cols} className="px-4 py-10 text-center text-sm text-rc-muted">{children}</td></tr>
);

/** Footer pager. Links keep every other search param (filters stay in the URL). */
export function TablePager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1; const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 border-t border-rc-border px-3.5 py-2.5 text-[13px] text-rc-muted">
      <span><span className="rc-num">{from.toLocaleString("en-US")}–{to.toLocaleString("en-US")}</span> of <span className="rc-num">{total.toLocaleString("en-US")}</span> · page {page} of {pages}</span>
      <span className="flex gap-1.5">
        {page > 1 ? <Link href={hrefFor(page - 1)} className={buttonClass("secondary", "sm")}>Previous</Link> : <span aria-disabled="true" className={buttonClass("secondary", "sm")}>Previous</span>}
        {page < pages ? <Link href={hrefFor(page + 1)} className={buttonClass("secondary", "sm")}>Next</Link> : <span aria-disabled="true" className={buttonClass("secondary", "sm")}>Next</span>}
      </span>
    </nav>
  );
}
