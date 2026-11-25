/** Small server-safe pieces shared by Settings, Health, QA and Account (redesign phase 8). */
import type { ReactNode } from "react";
import { Check, Lock, X } from "lucide-react";

/** Progress ring, 0–1, with optional centre text. Grows in once (rc-sweep). */
export function Ring({ value, size = 64, stroke = 6, color = "var(--rc-ink)", track = "var(--rc-track)", label, children }: { value: number; size?: number; stroke?: number; color?: string; track?: string; label: string; children?: ReactNode }) {
  const v = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r;
  return (
    <span role="img" aria-label={label} className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${v * c} ${c}`} className="animate-[rc-sweep_.8s_var(--rc-ease-inout)_both]" />}
      </svg>
      {children != null && <span className="rc-num relative text-sm font-semibold" aria-hidden="true">{children}</span>}
    </span>
  );
}

/** Round status mark: filled green check, red cross, or grey lock. Always next to words. */
export function Mark({ kind }: { kind: "ok" | "fail" | "lock" | "todo" }) {
  if (kind === "ok") return <span aria-hidden="true" className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-rc-success text-white"><Check className="size-3" strokeWidth={2.5} /></span>;
  if (kind === "fail") return <span aria-hidden="true" className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-rc-danger-tint text-rc-danger-text"><X className="size-3" strokeWidth={2.5} /></span>;
  if (kind === "lock") return <span aria-hidden="true" className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-[6px] bg-rc-subtle text-rc-muted"><Lock className="size-3" /></span>;
  return <span aria-hidden="true" className="inline-flex size-[18px] shrink-0 rounded-full border-[1.5px] border-rc-border-strong" />;
}

/** Page title block used by the phase 8 screens. */
export function PageTitle({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[240px] flex-1">
        <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">{title}</h1>
        {sub && <p className="mb-0 mt-1 text-sm text-rc-muted">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

/** Initials avatar; system actors are grey. */
export function Avatar({ name, system, size = 24, dark }: { name: string; system?: boolean; size?: number; dark?: boolean }) {
  const ini = name.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "?";
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-mono font-semibold ${system ? "bg-rc-subtle text-rc-muted" : dark ? "bg-rc-ink text-rc-on-ink" : "bg-rc-subtle text-rc-text-2"}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>
      {system ? "⚙" : ini}
    </span>
  );
}

export const ErrorNote = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="rounded-rc-card border border-rc-border bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">{children}</div>
);
