"use client";
/** Reconnect-styled server-action controls: a button (with hidden fields) and a small form. Show the result inline, refresh the page on success. */
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { ActionResult } from "@/components/action-types";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button";

type Act = (fd: FormData) => Promise<ActionResult<unknown>>;
type Res = { ok: boolean; text?: string } | null;

function useAct(action: Act, onDone?: (ok: boolean) => void) {
  const [pending, start] = useTransition(); const [res, setRes] = useState<Res>(null); const router = useRouter();
  const go = (fd: FormData) => start(async () => {
    const r = await action(fd);
    setRes(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
    onDone?.(r.ok);
  });
  return { pending, res, go };
}
const Status = ({ res, dark }: { res: Res; dark?: boolean }) => res?.text ? (
  <span role={res.ok ? "status" : "alert"} className={`text-xs ${res.ok ? (dark ? "text-[#9EDBB5]" : "text-rc-success-text") : (dark ? "text-[#F2A7A2]" : "text-rc-danger-text")}`}>{res.text}</span>
) : null;

export function ActButton({ action, fields = {}, children, variant = "secondary", size = "sm", icon, confirm, disabled, title, className = "", dark, onDone }: {
  action: Act; fields?: Record<string, string>; children: ReactNode; variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode; confirm?: string; disabled?: boolean; title?: string; className?: string; dark?: boolean; onDone?: (ok: boolean) => void;
}) {
  const { pending, res, go } = useAct(action, onDone);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={disabled || pending} title={title} aria-busy={pending} className={buttonClass(variant, size, className)}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); go(fd);
        }}>
        {pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : icon}{children}
      </button>
      <Status res={res} dark={dark} />
    </span>
  );
}

/** A form posting to a server action; `children` are its fields, the submit button is added. */
export function ActForm({ action, fields = {}, children, submit, variant = "primary", className = "flex flex-col gap-3", disabledReason, onDone }: {
  action: Act; fields?: Record<string, string>; children: ReactNode; submit: string; variant?: ButtonVariant; className?: string; disabledReason?: string; onDone?: (ok: boolean) => void;
}) {
  const { pending, res, go } = useAct(action, onDone);
  return (
    <form className={className} onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); for (const [k, v] of Object.entries(fields)) fd.set(k, v); go(fd); }}>
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending || !!disabledReason} title={disabledReason} aria-busy={pending} className={buttonClass(variant, "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}{submit}</button>
        <Status res={res} />
      </div>
    </form>
  );
}
