import { Check } from "lucide-react";
import { STEP_KEYS, STEP_LABELS, STEP_SHORT } from "@/lib/steps";

/**
 * Horizontal script stepper (Floor tile, live call drawer). `step` = furthest step reached (-1…4).
 * `live` marks the step after it as current (ring + breathing dot); a finished call shows reached steps only.
 */
export function ScriptStepper({ step, live = false, compact = false }: { step: number; live?: boolean; compact?: boolean }) {
  const current = live ? Math.min(step + 1, STEP_KEYS.length - 1) : -1;
  return (
    <div role="img" aria-label={`Script progress: ${step >= 0 ? STEP_LABELS[STEP_KEYS[step]] : "not connected"}${live ? ", in progress" : ""}`}>
      <div className="flex items-center gap-1.5" aria-hidden="true">
        {STEP_KEYS.map((k, i) => {
          const done = i <= step; const booked = done && k === "booked";
          const dot = done
            ? <span className={`flex size-[18px] shrink-0 items-center justify-center rounded-full text-white ${booked ? "animate-[rc-pop_.48s_var(--rc-ease-enter)_both]" : ""}`} style={{ background: "var(--rc-success)" }}><Check className="size-3" strokeWidth={2.5} /></span>
            : i === current
              ? <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 border-rc-ink"><span className="size-1.5 animate-[rc-breathe_1.4s_ease-in-out_infinite] rounded-full bg-rc-ink" /></span>
              : <span className="size-[18px] shrink-0 rounded-full border-[1.5px] border-[#C9C7C1]" />;
          return (
            <span key={k} className="contents">
              {i > 0 && <span className="h-0.5 flex-1 origin-left transition-colors duration-arrive" style={{ background: i <= step ? "var(--rc-success)" : "var(--rc-border)" }} />}
              {dot}
            </span>
          );
        })}
      </div>
      {!compact && (
        <div className="mt-1.5 grid grid-cols-5 gap-1 text-[11px] text-rc-muted" aria-hidden="true">
          {STEP_KEYS.map((k, i) => <span key={k} className={`${i === current || (!live && i === step) ? "font-semibold text-rc-text" : ""} ${i === STEP_KEYS.length - 1 ? "text-right" : i > 0 ? "text-center" : ""}`}>{STEP_SHORT[k]}</span>)}
        </div>
      )}
    </div>
  );
}

/** Vertical list "How far Reconnect got" (side panel). */
export function StepList({ step }: { step: number }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-[7px] p-0 text-[13px]">
      {STEP_KEYS.map((k, i) => {
        const ok = i <= step;
        return (
          <li key={k} className={`relative flex items-center gap-[9px] ${ok ? "text-rc-text" : "text-rc-faint"} [&:not(:last-child)]:after:absolute [&:not(:last-child)]:after:left-1.5 [&:not(:last-child)]:after:top-4 [&:not(:last-child)]:after:h-2.5 [&:not(:last-child)]:after:w-px [&:not(:last-child)]:after:bg-[#E2E0DB] [&:not(:last-child)]:after:content-['']`}>
            <span className={`size-[13px] shrink-0 rounded-full ${ok ? "bg-rc-ink" : "border-[1.5px] border-rc-border-strong"}`} aria-hidden="true" />
            {k === "booked" ? "Book with Tal" : STEP_SHORT[k] === "Text sent" ? "Text" : STEP_SHORT[k]}
            <span className="sr-only">{ok ? " (reached)" : " (not reached)"}</span>
          </li>
        );
      })}
    </ol>
  );
}
