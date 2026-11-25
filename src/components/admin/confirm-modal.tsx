"use client";
/**
 * Destructive confirm (handoff: "a modal with a typed confirm (LIVE) or required reason"). Native <dialog>: focus stays inside, Esc closes.
 * The browser check only enables the button; the server action checks the same rule again.
 */
import { useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { ActionResult } from "@/components/action-types";
import { buttonClass, type ButtonSize, type ButtonVariant } from "@/components/rc/button";

type Act = (fd: FormData) => Promise<ActionResult<unknown>>;
type Field =
  | { kind: "reason"; name: string; label: string; placeholder?: string; minLength: number }
  | { kind: "word"; name: string; label: string; word: string };

export function ConfirmModal({ action, fields = {}, field, title, children, trigger, triggerVariant = "secondary", triggerSize = "sm", triggerIcon, triggerClass = "", disabled, disabledReason, cancel, confirm, confirmVariant = "danger-solid" }: {
  action: Act; fields?: Record<string, string>; field: Field; title: string; children: ReactNode;
  trigger: ReactNode; triggerVariant?: ButtonVariant; triggerSize?: ButtonSize; triggerIcon?: ReactNode; triggerClass?: string; disabled?: boolean; disabledReason?: string;
  cancel: string; confirm: string; confirmVariant?: ButtonVariant;
}) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId(); const router = useRouter();
  const [value, setValue] = useState(""); const [err, setErr] = useState<string | null>(null); const [pending, start] = useTransition();
  const valid = field.kind === "reason" ? value.trim().length >= field.minLength : value.trim() === field.word;
  const close = () => { ref.current?.close(); setValue(""); setErr(null); };
  const submit = () => start(async () => {
    const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); fd.set(field.name, value);
    const r = await action(fd);
    if (r.ok) { close(); router.refresh(); } else setErr(r.error ?? "Something went wrong.");
  });
  return (
    <>
      <button type="button" disabled={disabled} title={disabled ? disabledReason : undefined} onClick={() => ref.current?.showModal()} className={buttonClass(triggerVariant, triggerSize, triggerClass)}>{triggerIcon}{trigger}</button>
      <dialog ref={ref} aria-labelledby={`${id}-t`} onClose={() => { setValue(""); setErr(null); }}
        onClick={(e) => { if (e.target === ref.current) close(); }}
        className="m-auto w-[min(520px,calc(100%-24px))] whitespace-normal rounded-[16px] text-left font-normal border-0 bg-rc-surface p-0 text-rc-text shadow-rc-drawer backdrop:bg-[var(--rc-backdrop)] open:animate-[rc-rise_.24s_var(--rc-ease-enter)_both]">
        <form className="flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); if (valid && !pending) submit(); }}>
          <h2 id={`${id}-t`} className="m-0 text-[19px] font-semibold leading-snug">{title}</h2>
          <div className="text-sm leading-normal text-rc-text-2">{children}</div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {field.label}
            {field.kind === "reason"
              ? <textarea name={field.name} value={value} onChange={(e) => setValue(e.target.value)} required minLength={field.minLength} maxLength={500} rows={3} placeholder={field.placeholder} className="rounded-rc-control border border-rc-border px-3 py-2 text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink" />
              : <input name={field.name} value={value} onChange={(e) => setValue(e.target.value)} required autoComplete="off" spellCheck={false} placeholder={field.word} className="h-10 rounded-rc-control border border-rc-border px-3 font-mono text-sm font-normal tracking-wider outline-none focus:ring-2 focus:ring-rc-ink" />}
          </label>
          {err && <p role="alert" className="m-0 text-[13px] text-rc-danger-text">{err}</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" onClick={close} className={buttonClass("secondary", "md")}>{cancel}</button>
            <button type="submit" disabled={!valid || pending} aria-busy={pending} className={buttonClass(confirmVariant, "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}{confirm}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
