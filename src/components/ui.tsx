import Link from "next/link";
import type { ReactNode } from "react";
import type { Tone } from "./format";

const TONES: Record<Tone, string> = {
  neutral: "bg-idle-bg text-idle-fg", good: "bg-ok-bg text-ok-fg", warn: "bg-warn-bg text-warn-fg",
  bad: "bg-err-bg text-err-fg", info: "bg-info-bg text-info-fg", brand: "bg-br-bg text-br-fg",
};
export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}
export function Card({ title, actions, children, className = "", id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`scroll-mt-4 overflow-hidden rounded-card border border-border bg-card shadow-card ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{title}</h2>{actions}
        </header>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}
export function PageHeader({ title, children, sub }: { title: ReactNode; children?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0"><h1 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[32px]">{title}</h1>{sub && <p className="mt-1.5 text-sm text-muted">{sub}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
export function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{children}</div>;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-panel border border-dashed border-field px-4 py-8 text-center text-sm text-muted">{children}</div>;
}
export function ErrorBox({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-field bg-err-bg px-4 py-3 text-sm text-err-fg">{children}</div>;
}
export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-panel border border-border bg-card px-4 py-3 shadow-card">
      <div className="text-[11px] uppercase tracking-[0.06em] text-muted">{label}</div>
      <div className="mt-0.5 text-[22px] font-semibold tabular-nums tracking-[-0.02em]">{value}</div>{sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}
export const tableCls = "w-full border-collapse text-left text-sm";
export const thCls = "whitespace-nowrap bg-card-muted px-3 py-3 text-xs font-medium uppercase tracking-[0.04em] text-muted";
export const tdCls = "border-b border-border px-3 py-3 align-top";
export const inputCls = "min-h-10 max-w-full rounded-field border border-field bg-card px-3.5 py-1.5 text-sm font-normal text-fg transition-[border-color,box-shadow] placeholder:text-muted focus:border-brand focus:outline-none focus:shadow-[0_0_0_4px_var(--ring)] disabled:cursor-not-allowed disabled:border-dis-bg disabled:bg-dis-bg disabled:text-dis-fg";
const btnBase = "inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-px hover:no-underline disabled:cursor-not-allowed disabled:!translate-y-0 disabled:!border-dis-bg disabled:!bg-dis-bg disabled:!text-dis-fg disabled:!shadow-none aria-disabled:cursor-not-allowed aria-disabled:!border-dis-bg aria-disabled:!bg-dis-bg aria-disabled:!text-dis-fg";
export const btnCls = `${btnBase} border-field bg-card text-fg hover:bg-hover`;
export const btnPrimary = `${btnBase} border-brand bg-brand font-semibold text-white shadow-primary hover:opacity-90`;
export const btnDanger = `${btnBase} border-err-fg bg-card font-semibold text-err-fg hover:bg-err-bg`;
export const btnSm = "!min-h-[34px] !px-3 !text-[13px]";
export const Label = ({ children, className = "" }: { children: ReactNode; className?: string }) => <label className={`flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-fg-secondary ${className}`}>{children}</label>;
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto rounded-card border border-border bg-card shadow-card">{children}</div>;
}
export function Pager({ base, page, pageSize, total }: { base: string; page: number; pageSize: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => `${base}${base.includes("?") ? "&" : "?"}page=${p}`;
  return (
    <nav aria-label="Pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
      <span>{total.toLocaleString("en-US")} total · page {page} of {pages}</span>
      <span className="flex gap-2">
        {page > 1 ? <Link className={btnCls} href={href(page - 1)}>Previous</Link> : <span className={btnCls} aria-disabled="true">Previous</span>}
        {page < pages ? <Link className={btnCls} href={href(page + 1)}>Next</Link> : <span className={btnCls} aria-disabled="true">Next</span>}
      </span>
    </nav>
  );
}
