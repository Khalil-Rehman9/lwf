import { QA_LABELS } from "./meta";

/** Same order as QA_KEYS in lib/qa.ts (kept here so client bundles do not pull the QA engine). */
const QA_KEYS = Object.keys(QA_LABELS) as (keyof typeof QA_LABELS)[];

export type QaDot = "pass" | "fail" | "none";
const COLOR: Record<QaDot, string> = { pass: "var(--rc-success)", fail: "var(--rc-danger)", none: "var(--rc-border)" };

/** Four QA dots in QA_KEYS order (Calls table). Title + sr text name the failed checks. */
export function QaDots({ dots }: { dots: QaDot[] }) {
  const failed = QA_KEYS.filter((_, i) => dots[i] === "fail").map((k) => QA_LABELS[k]);
  const text = dots.every((d) => d === "none") ? "No conversation to check" : failed.length ? `Failed: ${failed.join(", ")}` : "All 4 checks pass";
  return (
    <span title={text} className="inline-flex gap-[3px]">
      {QA_KEYS.map((k, i) => <span key={k} aria-hidden="true" className="size-[7px] rounded-full" style={{ background: COLOR[dots[i] ?? "none"] }} />)}
      <span className="sr-only">{text}</span>
    </span>
  );
}

type Check = { pass: boolean; evidence?: string } | undefined;
/** QA check list with Pass / Fail / Not checked (side panel, call detail). Evidence shows as a tooltip. */
export function QaList({ checks }: { checks: Partial<Record<(typeof QA_KEYS)[number], Check>> | null | undefined }) {
  return (
    <div className="flex flex-col rounded-[10px] border border-rc-border-soft">
      {QA_KEYS.map((k) => {
        const c = checks?.[k];
        const [text, color] = !c ? ["Not checked", "var(--rc-text-faint)"] : c.pass ? ["Pass", "var(--rc-success-text)"] : ["Fail", "var(--rc-danger-text)"];
        return (
          <div key={k} title={c?.evidence} className="flex items-center gap-2 border-b border-rc-border-soft px-3 py-2 text-[13px] last:border-b-0">
            <span className="flex-1">{QA_LABELS[k]}</span><span className="text-xs font-semibold" style={{ color }}>{text}</span>
          </div>
        );
      })}
    </div>
  );
}
