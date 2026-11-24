"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "./action-types";
import { btnCls, btnPrimary, btnDanger, btnSm } from "./ui";

type Variant = "default" | "primary" | "danger";
const CLS: Record<Variant, string> = { default: btnCls, primary: btnPrimary, danger: btnDanger };

/** Form that calls a server action, shows the result inline (role=status / alert) and refreshes server data. */
export function ActionForm({
  action, children, submit, variant = "default", className = "flex flex-wrap items-end gap-2", resetOnSuccess = false, compact = false, confirm, disabled, reason, onResult, extra,
}: {
  action: (fd: FormData) => Promise<ActionResult>; children?: ReactNode; submit: string; variant?: Variant; className?: string; resetOnSuccess?: boolean; compact?: boolean;
  confirm?: string; disabled?: boolean; reason?: string; onResult?: (r: ActionResult) => void; extra?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<ActionResult | null>(null);
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  return (
    <form
      ref={ref} className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData(e.currentTarget);
        start(async () => {
          const r = await action(fd);
          setRes(r); onResult?.(r);
          if (r.ok) { if (resetOnSuccess) ref.current?.reset(); router.refresh(); }
        });
      }}
    >
      {children}
      <button type="submit" disabled={pending || disabled} title={disabled ? reason ?? "Your role cannot do this" : undefined} className={`${CLS[variant]} ${compact ? btnSm : ""}`}>{pending ? "Working…" : submit}</button>
      {extra}
      {res && (res.ok
        ? (res.message && <span role="status" className="text-xs text-ok-fg">{res.message}</span>)
        : <span role="alert" className="text-xs text-err-fg">{res.error}</span>)}
    </form>
  );
}

/** One-click action with hidden fields. */
export function ActionButton({ action, fields = {}, label, ...rest }: { action: (fd: FormData) => Promise<ActionResult>; fields?: Record<string, string>; label: string; variant?: Variant; confirm?: string; disabled?: boolean; reason?: string; className?: string }) {
  return (
    <ActionForm action={action} submit={label} className={rest.className ?? "inline-flex flex-wrap items-center gap-2"} variant={rest.variant} confirm={rest.confirm} disabled={rest.disabled} reason={rest.reason} compact>
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    </ActionForm>
  );
}

/** Accessible on/off switch backed by a server action. */
export function ToggleSwitch({ action, fields = {}, on, label, disabled, title, confirm, danger }: { action: (fd: FormData) => Promise<ActionResult>; fields?: Record<string, string>; on: boolean; label: string; disabled?: boolean; title?: string; confirm?: string; danger?: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-col">
      <button
        type="button" role="switch" aria-checked={on} aria-label={`${label}: ${on ? "on" : "off"}`} title={title ?? `${label}: ${on ? "on" : "off"}`} disabled={disabled || pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); fd.set("on", on ? "false" : "true");
          start(async () => { const r = await action(fd); setErr(r.ok ? null : r.error); if (r.ok) router.refresh(); });
        }}
        className={`inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 enabled:hover:bg-hover ${on ? (danger ? "border-[#f59e0b] bg-warn-bg text-warn-fg" : "border-brand bg-br-bg text-br-fg") : "border-border bg-card text-muted"}`}
      >
        <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${on ? (danger ? "bg-[#f59e0b]" : "bg-brand") : "bg-[var(--dot-off)]"}`} />{label} {on ? "On" : "Off"}
      </button>
      {err && <span role="alert" className="mt-0.5 max-w-[16rem] text-xs text-err-fg">{err}</span>}
    </span>
  );
}
