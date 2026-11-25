"use client";
/** Upload leads modal: File → Match columns → Review → Import. Uses the existing import pipeline (/api/leads/import): nothing is saved until Import. */
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Download, FileUp, Loader2, TriangleAlert } from "lucide-react";
import { buttonClass } from "@/components/rc/button";
import { UrlModal, useClosePanel } from "@/components/rc/modal";

const FIELD_LABEL: Record<string, string> = {
  ownerNames: "Homeowner", phone: "Phone", altPhone: "Other phone", address: "Address", city: "City", state: "State", zip: "ZIP", propertyType: "Property type", yearBuilt: "Year built",
  avm: "Value (AVM)", totalDebt: "Total debt", equity: "Equity", ltv: "LTV", firstRate: "1st rate", lender: "Lender", doNotMail: "Do Not Mail", phoneType: "Phone type",
};
const FIELDS = Object.keys(FIELD_LABEL);
type Mapping = Record<string, string | null>;
type Report = { total: number; added: number; duplicate: number; invalidPhone: number; invalidValue: number; dnc: number; warnings: number };
type Preview = { headers: string[]; mapping: Mapping; report: Report; skippedReasons: Record<string, number>; skipped: { row: number; name: string; reason: string }[]; nationalDncChecked: boolean };
export const SKIP_LABEL: Record<string, string> = { invalid_phone: "No valid phone number", invalid_value: "A number is out of range", dnc: "On Do not call", duplicate_existing: "Already a lead", duplicate_in_file: "Twice in this file" };
const ERR: Record<string, string> = { file_too_large: "The file is too large (10 MB max).", phone_column_required: "Match a column to Phone first.", file_required: "Choose a file.", forbidden: "Your role cannot import leads.", unsupported_file_type: "Use a .csv or .xlsx file.", empty_file: "The file has no rows.", unreadable_file: "That file could not be read. Re-save it as .xlsx or .csv and try again." };

export function UploadModal() {
  return <UrlModal panel="upload" title="Upload leads"><UploadSteps /></UrlModal>;
}

function UploadSteps() {
  const router = useRouter(); const close = useClosePanel();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [file, setFile] = useState<File | null>(null); const [prev, setPrev] = useState<Preview | null>(null); const [mapping, setMapping] = useState<Mapping>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<{ added: number; skipped: number } | null>(null); const [all, setAll] = useState(false);

  async function post(mode: "preview" | "commit" | "skipped", m?: Mapping) {
    if (!file) return null;
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("file", file); fd.set("mode", mode); if (m) fd.set("mapping", JSON.stringify(m));
    try {
      const res = await fetch("/api/leads/import", { method: "POST", body: fd });
      if (mode === "skipped") { if (!res.ok) throw new Error(); return await res.blob(); }
      const j = await res.json();
      if (!res.ok) { setErr(ERR[j.error] ?? `Could not read the file (${j.error ?? res.status}).`); return null; }
      return j;
    } catch { setErr("Network error. Try again."); return null; } finally { setBusy(false); }
  }
  const headerField = (h: string) => Object.entries(mapping).find(([, v]) => v === h)?.[0] ?? "";
  const setHeader = (h: string, field: string) => setMapping((m) => { const n: Mapping = {}; for (const [k, v] of Object.entries(m)) n[k] = v === h ? null : v; if (field) n[field] = h; return n; });
  const skippedN = prev ? prev.report.total - prev.report.added : 0;
  const reasons = prev ? Object.entries(prev.skippedReasons).sort((a, b) => b[1] - a[1]) : [];
  const maxR = Math.max(1, ...reasons.map(([, n]) => n));

  const steps = (
    <ol className="m-0 flex list-none flex-wrap items-center gap-2 p-0 text-[13px]">
      {(["File", "Match columns", "Review"] as const).map((l, i) => {
        const n = i + 1; const state = step > n ? "done" : step === n || (step === 4 && n === 3) ? "cur" : "todo";
        return (
          <li key={l} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="h-px w-4 bg-rc-border-strong" />}
            <span aria-current={state === "cur" ? "step" : undefined} className={`inline-flex items-center gap-1.5 ${state === "done" ? "text-rc-success-text" : state === "cur" ? "font-semibold text-rc-text" : "text-rc-muted"}`}>
              <span className={`inline-flex size-5 items-center justify-center rounded-full text-[11px] ${state === "done" ? "bg-rc-success-text text-white" : state === "cur" ? "bg-rc-ink text-rc-on-ink" : "border border-rc-border-strong"}`}>{state === "done" ? <Check className="size-3" aria-hidden="true" /> : n}</span>{l}
            </span>
          </li>
        );
      })}
    </ol>
  );
  const footer = (note: ReactNode, children: ReactNode) => (
    <footer className="flex flex-wrap items-center gap-3 border-t border-rc-border px-5 py-3.5"><p className="m-0 min-w-[200px] flex-1 text-[13px] text-rc-muted">{note}</p><div className="flex gap-2">{children}</div></footer>
  );

  return (
    <>
      <div className="flex max-h-[min(70vh,620px)] flex-col gap-3.5 overflow-y-auto px-5 py-4">
        {steps}
        {err && <div role="alert" className="rounded-[8px] bg-rc-danger-tint px-3 py-2 text-[13px] text-rc-danger-strong">{err}</div>}
        {step === 1 && (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-rc-card border border-dashed border-rc-border-strong bg-rc-subtle px-4 py-9 text-center focus-within:ring-2 focus-within:ring-rc-ink hover:bg-rc-canvas">
            <FileUp className="size-6 text-rc-text-2" aria-hidden="true" />
            <span className="text-sm font-medium">{file ? file.name : "Choose a .csv or .xlsx file"}</span>
            <span className="text-xs text-rc-muted">{file ? `${(file.size / 1024).toFixed(0)} KB · click to pick another` : "Title-company exports or any sheet with a name, phone and city. 10 MB max."}</span>
            <input type="file" accept=".csv,.xlsx" className="sr-only" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPrev(null); setErr(null); }} />
          </label>
        )}
        {step === 2 && prev && (
          <>
            <p className="rc-num m-0 text-[13px] text-rc-text-2">{file?.name} · {prev.report.total} rows · {prev.headers.length} columns found</p>
            {!mapping.phone && <p className="m-0 flex items-center gap-1.5 rounded-[8px] bg-rc-warning-tint px-3 py-2 text-[13px] text-rc-warning-strong"><TriangleAlert className="size-3.5" aria-hidden="true" />Needs you: match one column to Phone.</p>}
            <div className="overflow-hidden rounded-rc-card border border-rc-border">
              {prev.headers.map((h) => {
                const f = headerField(h);
                return (
                  <div key={h} className="grid grid-cols-[minmax(0,1fr)_16px_minmax(0,1fr)_auto] items-center gap-2 border-b border-rc-border-soft px-3 py-2 last:border-b-0">
                    <span className="truncate font-mono text-[13px]" title={h}>{h}</span>
                    <ArrowRight className="size-3.5 text-rc-faint" aria-hidden="true" />
                    <select aria-label={`Field for ${h}`} value={f} onChange={(e) => setHeader(h, e.target.value)} className="h-8 min-w-0 rounded-[6px] border border-rc-border bg-rc-surface px-1.5 text-[13px]">
                      <option value="">Not used</option>{FIELDS.map((k) => <option key={k} value={k}>{FIELD_LABEL[k]}</option>)}
                    </select>
                    <span className={`w-16 text-right text-xs ${f ? "text-rc-success-text" : "text-rc-muted"}`}>{f ? "Matched" : "Not used"}</span>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {(step === 3 || step === 4) && prev && (
          <>
            <div className="flex items-end justify-between gap-3">
              <span><span className="rc-num text-[30px] font-medium leading-none">{prev.report.added}</span> <span className="text-[13px] text-rc-success-text">ready to import</span></span>
              <span className="text-right"><span className="rc-num text-[30px] font-medium leading-none text-rc-danger-text">{skippedN}</span> <span className="text-[13px] text-rc-danger-text">skipped</span></span>
            </div>
            <div role="img" aria-label={`${prev.report.added} ready, ${skippedN} skipped`} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-rc-track">
              {prev.report.added > 0 && <span className="bg-rc-ink" style={{ flex: prev.report.added }} />}
              {skippedN > 0 && <span style={{ flex: skippedN, background: "repeating-linear-gradient(-45deg,var(--rc-danger) 0 3px,transparent 3px 6px)" }} />}
            </div>
            {reasons.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
                {reasons.map(([r, n]) => <li key={r} className="grid grid-cols-[140px_1fr_28px] items-center gap-3"><span>{SKIP_LABEL[r] ?? r}</span><span className="h-1 overflow-hidden rounded-full bg-rc-track"><span className="block h-full rounded-full bg-rc-danger" style={{ width: `${(n / maxR) * 100}%` }} /></span><span className="rc-num text-right">{n}</span></li>)}
              </ul>
            )}
            {prev.skipped.length > 0 && (
              <div className="overflow-hidden rounded-rc-card border border-rc-border">
                <div className="flex justify-between bg-rc-subtle px-3 py-2"><span className="rc-label">Skipped rows</span><span className="rc-num text-xs text-rc-muted">{Math.min(all ? prev.skipped.length : 3, prev.skipped.length)} of {skippedN}</span></div>
                {(all ? prev.skipped : prev.skipped.slice(0, 3)).map((r) => (
                  <div key={r.row} className="grid grid-cols-[64px_1fr_auto] items-center gap-2 border-t border-rc-border-soft px-3 py-2 text-[13px]">
                    <span className="rc-num text-rc-muted">row {r.row}</span><span className="truncate">{r.name}</span><span className="rounded-[5px] bg-rc-danger-tint px-1.5 text-xs leading-5 text-rc-danger-text">{SKIP_LABEL[r.reason] ?? r.reason}</span>
                  </div>
                ))}
                {!all && prev.skipped.length > 3 && <button type="button" onClick={() => setAll(true)} className="w-full border-t border-rc-border-soft px-3 py-2 text-left text-[13px] text-rc-text-2 hover:bg-rc-canvas">Show {prev.skipped.length - 3} more</button>}
              </div>
            )}
            {skippedN > 0 && (
              <button type="button" disabled={busy} onClick={async () => {
                const b = await post("skipped", mapping); if (!(b instanceof Blob)) return;
                const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = `${(file?.name ?? "leads").replace(/\.[^.]+$/, "")}-skipped.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
              }} className="flex items-center gap-2 rounded-rc-card border border-dashed border-rc-border-strong px-3 py-3 text-left text-[13px] font-medium hover:bg-rc-canvas">
                <Download className="size-3.5" aria-hidden="true" /><span className="flex-1">Download {skippedN} skipped rows (.csv)</span><span className="font-mono text-[11px] font-normal text-rc-muted">original columns + reason</span>
              </button>
            )}
            {prev.report.warnings > 0 && <p className="m-0 text-xs text-rc-warning-strong">{prev.report.warnings} row{prev.report.warnings === 1 ? " has" : "s have"} a data warning (they still import; look for the amber tag).</p>}
            {!prev.nationalDncChecked && <p className="m-0 text-xs text-rc-muted">The national Do Not Call registry is not checked for imports yet. Only the internal Do not call list is.</p>}
            {step === 4 && done && <p role="status" className="m-0 rounded-[8px] bg-rc-success-tint px-3 py-2 text-[13px] text-rc-success-text">Imported {done.added} lead{done.added === 1 ? "" : "s"}.{done.skipped ? ` ${done.skipped} skipped.` : ""}</p>}
          </>
        )}
      </div>
      {step === 1 && (
        footer("Next: match the columns. Nothing is saved until you press Import.", <>
          <button type="button" disabled={!file || busy} onClick={async () => { const j = await post("preview"); if (j) { setPrev(j); setMapping(j.mapping); setStep(2); } }} className={buttonClass("primary", "md")}>{busy && <Loader2 className="animate-spin" aria-hidden="true" />}Next</button>
        </>)
      )}
      {step === 2 && prev && (
        footer("Next: we check DNC, landlines and duplicates. Nothing is saved until you press Import.", <>
          <button type="button" onClick={() => setStep(1)} className={buttonClass("secondary", "md")}>Back</button>
          <button type="button" disabled={busy || !mapping.phone} onClick={async () => { const j = await post("preview", mapping); if (j) { setPrev(j); setStep(3); } }} className={buttonClass("primary", "md")}>{busy && <Loader2 className="animate-spin" aria-hidden="true" />}Check {prev.report.total} rows</button>
        </>)
      )}
      {step === 3 && prev && (
        footer("Skipped rows are not saved. Fix them in the sheet and upload again.", <>
          <button type="button" onClick={() => setStep(2)} className={buttonClass("secondary", "md")}>Back</button>
          <button type="button" disabled={busy || prev.report.added === 0} onClick={async () => { const j = await post("commit", mapping); if (j) { setDone({ added: j.report.added, skipped: j.report.total - j.report.added }); setStep(4); router.refresh(); } }} className={buttonClass("primary", "md")}>{busy && <Loader2 className="animate-spin" aria-hidden="true" />}Import {prev.report.added} rows</button>
        </>)
      )}
      {step === 4 && (
        footer("The new leads are on the Leads list. Campaigns pick them up by ZIP and city.", <>
          <button type="button" onClick={close} className={buttonClass("primary", "md")}>Done</button>
        </>)
      )}
    </>
  );
}
