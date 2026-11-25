/** Server-safe bits shared by the Leads table, the lead drawer and Lead detail. */
import { TriangleAlert } from "lucide-react";
import { Pill, type ToneName } from "@/components/rc";
import { STATUS_LABEL } from "@/lib/read-leads";

const STATUS_TONE: Record<string, ToneName> = { new: "neutral", in_progress: "info", booked: "success", callback: "warning", declined: "neutral", removed: "danger", exhausted: "neutral" };
export const StatusPill = ({ status }: { status: string }) => <Pill tone={STATUS_TONE[status] ?? "neutral"}>{STATUS_LABEL[status] ?? status}</Pill>;

/** Amber data-warning tag: "1 warning · Debt is higher than value" (all warnings in the tooltip). */
export function WarningTag({ warnings, compact }: { warnings: string[]; compact?: boolean }) {
  if (!warnings.length) return null;
  const text = `${warnings.length} warning${warnings.length > 1 ? "s" : ""}${compact ? "" : ` · ${warnings[0]}`}`;
  return <span title={warnings.join(" · ")} className="inline-flex max-w-full items-center gap-1 truncate rounded-[5px] bg-rc-warning-tint px-1.5 text-[11px] font-medium leading-[18px] text-rc-warning-strong"><TriangleAlert className="size-3 shrink-0" aria-hidden="true" />{text}</span>;
}
/** Small amber icon with the warnings as its label (next to names). */
export const WarningIcon = ({ warnings }: { warnings: string[] }) => warnings.length ? (
  <span role="img" aria-label={`Data warning: ${warnings.join(", ")}`} title={warnings.join(" · ")} className="inline-flex text-rc-warning"><TriangleAlert className="size-4" aria-hidden="true" strokeWidth={1.75} /></span>
) : null;

/** LTV bar: ink up to 80%, red above (handoff). */
export function LtvBar({ ltv, className = "" }: { ltv: number | null; className?: string }) {
  if (ltv == null) return null;
  const v = Math.max(0, Math.min(1, ltv / 100));
  return <span role="img" aria-label={`LTV ${ltv}%`} className={`block h-1 overflow-hidden rounded-full bg-rc-track ${className}`}><span className="block h-full origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_both] rounded-full" style={{ width: `${v * 100}%`, minWidth: 3, background: ltv > 80 ? "var(--rc-danger)" : "var(--rc-ink)" }} /></span>;
}
export const pctNum = (n: number | null | undefined, digits = 0) => (n == null ? "—" : `${digits ? n.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "") : Math.round(n)}%`);
export const PHONE_TYPE: Record<string, string> = { cell: "Cell", landline: "Landline", unknown: "Line type unknown" };
