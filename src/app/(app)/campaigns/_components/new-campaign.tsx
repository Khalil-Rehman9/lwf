"use client";
/** New campaign modal, 2 steps: 1) who to call (area, script, tries, options), 2) who can be called (eligible preview with blocked reasons) and create. Uses the existing campaign actions. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Minus, Plus, X } from "lucide-react";
import { buttonClass } from "@/components/rc/button";
import { Donut } from "@/components/rc/charts";
import { Switch } from "@/components/rc/switch";
import { UrlModal, useClosePanel } from "@/components/rc/modal";
import { createCampaignAction, previewCampaignAction, type PreviewData } from "@/app/actions/campaigns";

const REASON: Record<string, string> = { dnc: "Do not call", landline_script_a: "Landline", no_consent: "No consent", suppressed: "Suppressed", max_attempts: "No tries left", invalid_phone: "Invalid phone number", do_not_mail: "Do Not Mail" };
type Form = { name: string; zips: string[]; cities: string[]; mode: "A" | "B" | "AB_alternate"; tries: number; cellOnly: boolean; excludeDnm: boolean; start: boolean };

export function NewCampaignModal({ cities }: { cities: { city: string; n: number }[] }) {
  return <UrlModal panel="new" title="New campaign" sub="Saved as a draft until you start it." width={900}><Steps cities={cities} /></UrlModal>;
}

function Steps({ cities }: { cities: { city: string; n: number }[] }) {
  const router = useRouter(); const close = useClosePanel();
  const [f, setF] = useState<Form>({ name: "", zips: [], cities: [], mode: "AB_alternate", tries: 3, cellOnly: true, excludeDnm: true, start: false });
  const [zip, setZip] = useState(""); const [step, setStep] = useState<1 | 2>(1);
  const [prev, setPrev] = useState<(PreviewData & { dnm: number }) | null>(null); const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const fd = (o: Partial<Form> = {}) => {
    const x = { ...f, ...o }; const d = new FormData();
    d.set("name", x.name.trim()); d.set("zips", x.zips.join(",")); d.set("cities", x.cities.join(",")); d.set("variantMode", x.mode); d.set("maxAttempts", String(x.tries));
    if (x.cellOnly) d.set("cellOnly", "on"); if (x.excludeDnm) d.set("excludeDoNotMail", "on"); if (x.start) d.set("start", "on");
    return d;
  };
  const addZip = () => { const z = zip.trim(); if (/^\d{5}$/.test(z) && !f.zips.includes(z)) set("zips", [...f.zips, z]); setZip(""); };
  const check = () => start(async () => {
    setErr(null);
    const [a, b] = await Promise.all([previewCampaignAction(fd()), f.excludeDnm ? previewCampaignAction(fd({ excludeDnm: false })) : Promise.resolve(null)]);
    if (!a.ok || !a.data) { setErr(a.ok ? "Could not check the leads." : a.error); return; }
    setPrev({ ...a.data, dnm: b && b.ok && b.data ? Math.max(0, b.data.matching - a.data.matching) : 0 }); setStep(2);
  });
  const create = () => start(async () => {
    const r = await createCampaignAction(fd());
    if (!r.ok) { setErr(r.error); return; }
    router.refresh(); close();
  });
  const label = "flex flex-col gap-1.5 text-[13px] font-medium";
  const blocked = prev ? Object.values(prev.skipped).reduce((a, n) => a + n, 0) + prev.dnm : 0;
  const pool = prev ? prev.matching + prev.dnm : 0;
  const reasons = prev ? [...Object.entries(prev.skipped), ...(prev.dnm ? [["do_not_mail", prev.dnm] as [string, number]] : [])].sort((a, b) => b[1] - a[1]) : [];
  const maxR = Math.max(1, ...reasons.map(([, n]) => n));

  return (
    <>
      <div className="flex max-h-[min(72vh,640px)] flex-col overflow-y-auto">
        <ol className="m-0 flex list-none items-center gap-2 px-5 pt-4 text-[13px]">
          {(["Who to call", "Who can be called"] as const).map((l, i) => (
            <li key={l} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden="true" className="h-px w-4 bg-rc-border-strong" />}
              <span aria-current={step === i + 1 ? "step" : undefined} className={`inline-flex items-center gap-1.5 ${step > i + 1 ? "text-rc-success-text" : step === i + 1 ? "font-semibold" : "text-rc-muted"}`}>
                <span className={`inline-flex size-5 items-center justify-center rounded-full text-[11px] ${step > i + 1 ? "bg-rc-success-text text-white" : step === i + 1 ? "bg-rc-ink text-rc-on-ink" : "border border-rc-border-strong"}`}>{step > i + 1 ? <Check className="size-3" aria-hidden="true" /> : i + 1}</span>{l}
              </span>
            </li>
          ))}
        </ol>
        {err && <div role="alert" className="mx-5 mt-3 rounded-[8px] bg-rc-danger-tint px-3 py-2 text-[13px] text-rc-danger-strong">{err}</div>}
        {step === 1 ? (
          <div className="flex flex-col gap-4 px-5 py-4">
            <label className={label}>Name
              <input value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={120} required placeholder="e.g. Agoura Hills · equity $1M+" className="h-10 rounded-rc-control border border-rc-border px-3 text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink" />
            </label>
            <div className={label}><span>ZIP codes <span className="font-normal text-rc-muted">blank = all</span></span>
              <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-rc-control border border-rc-border px-2 py-1 focus-within:ring-2 focus-within:ring-rc-ink">
                {f.zips.map((z) => <span key={z} className="rc-num inline-flex h-7 items-center gap-1 rounded-[6px] bg-rc-subtle px-2 text-[13px] font-normal">{z}<button type="button" aria-label={`Remove ZIP ${z}`} onClick={() => set("zips", f.zips.filter((x) => x !== z))} className="text-rc-muted hover:text-rc-text"><X className="size-3" aria-hidden="true" /></button></span>)}
                <input value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))} onKeyDown={(e) => { if (e.key === "Enter" || e.key === "," || e.key === " ") { e.preventDefault(); addZip(); } else if (e.key === "Backspace" && !zip && f.zips.length) set("zips", f.zips.slice(0, -1)); }} onBlur={addZip}
                  inputMode="numeric" aria-label="Add ZIP code" placeholder="Add ZIP…" className="h-7 min-w-[90px] flex-1 bg-transparent text-[13px] font-normal outline-none" />
              </div>
            </div>
            <div className={label}><span>Cities <span className="font-normal text-rc-muted">blank = all</span></span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cities">
                {cities.length === 0 && <span className="text-[13px] font-normal text-rc-muted">No leads yet.</span>}
                {cities.map((c) => { const on = f.cities.includes(c.city); return (
                  <button key={c.city} type="button" aria-pressed={on} onClick={() => set("cities", on ? f.cities.filter((x) => x !== c.city) : [...f.cities, c.city])}
                    className={`inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 text-[13px] ${on ? "border-rc-ink bg-rc-ink font-semibold text-rc-on-ink" : "border-rc-border font-normal hover:bg-rc-canvas"}`}>
                    {c.city}<span className={`rc-num text-xs ${on ? "text-rc-dark-muted" : "text-rc-muted"}`}>{c.n}</span>
                  </button>
                ); })}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <div className={`${label} flex-1`}>Script
                <span role="radiogroup" aria-label="Script" className="inline-flex rounded-rc-control border border-rc-border bg-rc-canvas p-[3px]">
                  {([["A", "A only"], ["B", "B only"], ["AB_alternate", "A/B alternate"]] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={f.mode === v} onClick={() => set("mode", v)} className={`h-8 flex-1 rounded-[6px] px-3 text-[13px] font-medium ${f.mode === v ? "bg-rc-surface shadow-[0_0_0_1px_var(--rc-border)]" : "text-rc-text-2"}`}>{l}</button>)}
                </span>
              </div>
              <div className={label}>Max tries per lead
                <span className="inline-flex h-10 items-center rounded-rc-control border border-rc-border">
                  <button type="button" aria-label="Fewer tries" disabled={f.tries <= 1} onClick={() => set("tries", f.tries - 1)} className="flex size-10 items-center justify-center disabled:text-rc-faint"><Minus className="size-3.5" aria-hidden="true" /></button>
                  <output aria-live="polite" className="rc-num w-8 text-center text-sm">{f.tries}</output>
                  <button type="button" aria-label="More tries" disabled={f.tries >= 5} onClick={() => set("tries", f.tries + 1)} className="flex size-10 items-center justify-center disabled:text-rc-faint"><Plus className="size-3.5" aria-hidden="true" /></button>
                </span>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-start gap-3 rounded-rc-card border border-rc-border p-3"><Switch on={f.cellOnly} onChange={(v) => set("cellOnly", v)} label="Cell numbers only" hideLabel /><span><span className="block text-[13px] font-medium">Cell numbers only</span><span className="block text-xs text-rc-muted">Skip landlines</span></span></div>
              <div className="flex items-start gap-3 rounded-rc-card border border-rc-border p-3"><Switch on={f.excludeDnm} onChange={(v) => set("excludeDnm", v)} label="Exclude Do Not Mail leads" hideLabel /><span><span className="block text-[13px] font-medium">Exclude “Do Not Mail” leads</span><span className="block text-xs text-rc-muted">From the title-company export</span></span></div>
            </div>
          </div>
        ) : prev && (
          <div className="grid gap-5 px-5 py-4 md:grid-cols-[1fr_300px]">
            <div className="flex flex-col gap-3">
              <dl className="m-0 divide-y divide-rc-border-soft rounded-rc-card border border-rc-border text-[13px]">
                {([["Name", f.name || "—"], ["ZIP codes", f.zips.join(", ") || "All"], ["Cities", f.cities.join(", ") || "All"], ["Script", f.mode === "AB_alternate" ? "A/B alternate" : `${f.mode} only`], ["Max tries per lead", String(f.tries)], ["Cell numbers only", f.cellOnly ? "Yes" : "No"], ["Do Not Mail leads", f.excludeDnm ? "Excluded" : "Included"]] as [string, string][]).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 px-3 py-2"><dt className="text-rc-muted">{k}</dt><dd className="m-0 text-right">{v}</dd></div>
                ))}
              </dl>
              <div className="flex items-start gap-3 rounded-rc-card border border-rc-border p-3"><Switch on={f.start} onChange={(v) => set("start", v)} label="Start right away" hideLabel /><span><span className="block text-[13px] font-medium">Start right away</span><span className="block text-xs text-rc-muted">{f.start ? "The dialer starts in the calling window" : "Off = save as draft"}</span></span></div>
            </div>
            <div className="flex flex-col gap-3 rounded-rc-card bg-rc-subtle p-4">
              <span className="rc-label">Who can be called</span>
              <div className="relative mx-auto">
                <Donut value={prev.eligible} total={pool} size={132} color="var(--rc-ink)" rest="var(--rc-danger-tint)" label={`${prev.eligible} of ${pool} can be called`} />
                <span className="absolute inset-0 flex flex-col items-center justify-center"><span className="rc-num text-[28px] font-medium leading-none">{prev.eligible}</span><span className="text-xs text-rc-text-2">can be called</span></span>
              </div>
              {reasons.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
                  {reasons.map(([r, n]) => <li key={r} className="grid grid-cols-[96px_1fr_24px] items-center gap-2"><span>{REASON[r] ?? r}</span><span className="h-1 overflow-hidden rounded-full bg-rc-track"><span className="block h-full rounded-full bg-rc-danger" style={{ width: `${(n / maxR) * 100}%` }} /></span><span className="rc-num text-right">{n}</span></li>)}
                </ul>
              ) : <p className="m-0 text-[13px] text-rc-muted">Nothing blocked.</p>}
              <p className="m-0 text-xs text-rc-muted"><span className="rc-num">{blocked}</span> blocked of <span className="rc-num">{pool}</span> in the pool. Booked and removed leads are left out. Kill switch, calling hours, cooldown and minutes are checked at dial time.</p>
            </div>
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-3 border-t border-rc-border px-5 py-3.5">
        <p className="m-0 min-w-[200px] flex-1 text-[13px] text-rc-muted">{step === 1 ? "Next: we check who can be called. Nothing is saved yet." : f.start ? "It starts calling in the calling window." : "You can start it from the list."}</p>
        <div className="flex gap-2">
          {step === 1 ? <button type="button" onClick={close} className={buttonClass("secondary", "md")}>Cancel</button> : <button type="button" onClick={() => setStep(1)} className={buttonClass("secondary", "md")}>Back</button>}
          {step === 1
            ? <button type="button" disabled={pending || !f.name.trim()} title={!f.name.trim() ? "Give the campaign a name" : undefined} onClick={check} className={buttonClass("primary", "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}Check leads</button>
            : <button type="button" disabled={pending || !prev || prev.matching === 0} onClick={create} className={buttonClass("primary", "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}{f.start ? "Create and start" : "Create draft"}</button>}
        </div>
      </footer>
    </>
  );
}
