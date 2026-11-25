"use client";
/** On/off switch (handoff: lead flags, campaign options). Green when on; `danger` turns it red (Suppressed, DNC). Pure UI: the caller saves the change. */
export function Switch({ on, onChange, label, hideLabel, danger, disabled, title, size = "md", busy }: {
  on: boolean; onChange?: (next: boolean) => void; label: string; hideLabel?: boolean; danger?: boolean; disabled?: boolean; title?: string; size?: "sm" | "md"; busy?: boolean;
}) {
  const track = size === "sm" ? "h-4 w-7" : "h-6 w-[38px]"; const knob = size === "sm" ? "size-3" : "size-[18px]"; const move = size === "sm" ? "translate-x-3" : "translate-x-[14px]";
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={hideLabel ? label : undefined} title={title} disabled={disabled || busy} aria-busy={busy || undefined}
      onClick={() => onChange?.(!on)}
      className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-full text-[13px] max-md:min-h-11 max-md:min-w-11 max-md:justify-center text-rc-text-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
      <span className={`relative inline-flex shrink-0 items-center rounded-full p-[3px] transition-colors duration-hover ${track} ${on ? (danger ? "bg-rc-danger" : "bg-rc-success-text") : "bg-rc-track"}`}>
        <span className={`block rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,.2)] transition-transform duration-hover ease-standard ${knob} ${on ? move : ""}`} />
      </span>
      {!hideLabel && <span>{label}</span>}
    </button>
  );
}
