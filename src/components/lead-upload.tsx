"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnPrimary, inputCls, Card, ErrorBox, Badge, tableCls, thCls, tdCls } from "./ui";

const FIELDS = ["ownerNames", "phone", "altPhone", "address", "city", "state", "zip", "propertyType", "yearBuilt", "avm", "totalDebt", "equity", "ltv", "firstRate", "lender", "doNotMail", "phoneType"] as const;
type Mapping = Partial<Record<(typeof FIELDS)[number], string | null>>;
type Report = { total: number; added: number; duplicate: number; invalidPhone: number; dnc: number; warnings: number };
type Preview = { headers: string[]; mapping: Mapping; sample: Record<string, string | number | null>[]; report: Report; warningsSample: string[] };
type Committed = { batchId: string; report: Report; hasRejected: boolean; nationalDncChecked: boolean };
const ERR: Record<string, string> = { file_too_large: "File is too large (10 MB max).", phone_column_required: "Map a phone column first.", file_required: "Choose a file.", forbidden: "Your role cannot import leads.", unsupported_file: "Use a .csv or .xlsx file." };

export function LeadUpload() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [done, setDone] = useState<Committed | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(mode: "preview" | "commit", m?: Mapping) {
    if (!file) return;
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("file", file); fd.set("mode", mode); if (m) fd.set("mapping", JSON.stringify(m));
    try {
      const res = await fetch("/api/leads/import", { method: "POST", body: fd });
      const j = await res.json();
      if (!res.ok) { setErr(ERR[j.error] ?? `Import failed (${j.error ?? res.status}).`); return; }
      if (mode === "preview") { setPrev(j); setMapping(j.mapping); setDone(null); } else { setDone(j); setPrev(null); router.refresh(); }
    } catch { setErr("Network error. Try again."); } finally { setBusy(false); }
  }
  const R = ({ r }: { r: Report }) => (
    <dl className="grid grid-cols-3 gap-2 text-center text-sm sm:grid-cols-6">
      {([["Rows", r.total], ["Added", r.added], ["Duplicates", r.duplicate], ["Invalid phone", r.invalidPhone], ["On DNC", r.dnc], ["Warnings", r.warnings]] as [string, number][]).map(([k, v]) => (
        <div key={k} className="rounded-field border border-border px-2 py-1.5"><dt className="text-xs text-muted">{k}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd></div>
      ))}
    </dl>
  );
  return (
    <Card title="Upload leads (.csv or .xlsx)">
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" accept=".csv,.xlsx" aria-label="Lead file" className="max-w-full text-sm text-fg-secondary file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-full file:border file:border-field file:bg-card file:px-4 file:text-sm file:font-medium file:text-fg hover:file:bg-hover" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPrev(null); setDone(null); setErr(null); }} />
        <button type="button" disabled={!file || busy} className={btnCls} onClick={() => send("preview")}>{busy && !prev ? "Reading…" : "Preview"}</button>
      </div>
      <p className="mt-1 text-xs text-muted">Title-company exports or any sheet with name, phone and city. Nothing is saved until you press Import.</p>
      {err && <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>}
      {prev && (
        <div className="mt-4 flex flex-col gap-4">
          <div><h3 className="mb-1 text-sm font-semibold">Dry run</h3><R r={prev.report} /></div>
          <details open><summary className="cursor-pointer text-sm font-semibold">Column mapping</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {FIELDS.map((f) => (
                <label key={f} className="flex flex-col gap-0.5 text-xs text-fg-secondary">{f}{f === "phone" ? " *" : ""}
                  <select className={inputCls} value={mapping[f] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [f]: e.target.value || null }))}><option value="">(none)</option>{prev.headers.map((h) => <option key={h} value={h}>{h}</option>)}</select>
                </label>
              ))}
            </div>
            <button type="button" disabled={busy} className={`${btnCls} mt-2`} onClick={() => send("preview", mapping)}>Apply mapping</button>
          </details>
          {prev.warningsSample.length > 0 && <p className="text-xs text-warn-fg">Data warnings: {prev.warningsSample.join(", ")}</p>}
          <div className="overflow-x-auto rounded-field border border-border">
            <table className={tableCls}><thead><tr>{["Owner", "Phone", "Address", "City", "ZIP", "AVM", "Equity", "LTV", "Warnings"].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr></thead>
              <tbody>{prev.sample.map((r, i) => <tr key={i}>{["ownerNames", "phone", "address", "city", "zip", "avm", "equity", "ltv", "warnings"].map((k) => <td key={k} className={tdCls}>{r[k] ?? "—"}</td>)}</tr>)}</tbody></table>
          </div>
          <div><button type="button" disabled={busy || !mapping.phone} className={btnPrimary} onClick={() => send("commit", mapping)}>{busy ? "Importing…" : `Import ${prev.report.added} new leads`}</button>{!mapping.phone && <span className="ml-2 text-xs text-err-fg">Map the phone column first.</span>}</div>
        </div>
      )}
      {done && (
        <div className="mt-4 flex flex-col gap-2" role="status">
          <div className="flex items-center gap-2 text-sm font-semibold">Import finished <Badge tone="good">{done.report.added} added</Badge></div>
          <R r={done.report} />
          {!done.nationalDncChecked && <p className="text-xs text-muted">National Do Not Call registry was not checked for this import.</p>}
          {done.hasRejected && <a className="text-sm text-link hover:underline" href={`/api/leads/import?batch=${done.batchId}`}>Download rejected rows (CSV)</a>}
        </div>
      )}
    </Card>
  );
}
