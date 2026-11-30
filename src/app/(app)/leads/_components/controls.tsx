"use client";
/** Leads client controls: number reveal, flag switches, Call… menu, row selection + bulk bar (Bulk call, Suppress, DNC), auto-submitting filter selects. Every write goes through the existing server actions. */
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Ban, ChevronDown, Loader2, Phone, PhoneOutgoing } from "lucide-react";
import { BulkCallModal, type BulkPick } from "@/app/(app)/campaigns/_components/new-campaign";
import { buttonClass } from "@/components/rc/button";
import { Switch } from "@/components/rc/switch";
import { maskPhone } from "@/lib/mask";
import { bulkLeadsAction, callNowAction, dncLeadAction, flagAction, showNumberAction } from "@/app/actions/leads";

/** Masked number + Show. Show reveals this one number (logged on the server) and turns into a green "Logged" tag. */
export function RevealNumber({ leadId, masked, allowed, className = "" }: { leadId: string; masked: string; allowed: boolean; className?: string }) {
  const [full, setFull] = useState<string | null>(null); const [logged, setLogged] = useState(false); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  return (
    <span className={`relative z-[1] inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}>
      <span className="rc-num text-[13px]">{full ?? masked}</span>
      {logged ? <span title="This reveal is in the audit log" className="rounded-[5px] bg-rc-success-tint px-1.5 text-[11px] font-medium leading-[18px] text-rc-success-text">Logged</span>
        : allowed && (
          <button type="button" disabled={busy} className="h-5 rounded-[5px] border border-rc-border px-1.5 text-[11px] max-md:h-11 max-md:min-w-11 font-medium text-rc-text-2 hover:bg-rc-canvas disabled:opacity-60" onClick={async () => {
            setBusy(true); const fd = new FormData(); fd.set("leadId", leadId);
            const r = await showNumberAction(fd); setBusy(false);
            if (r.ok && r.data) { setFull(maskless(r.data.phone)); setLogged(true); setErr(null); t.current = setTimeout(() => setFull(null), 30_000); } else if (!r.ok) setErr(r.error);
          }}>Show</button>
        )}
      {err && <span role="alert" className="text-[11px] text-rc-danger-text">{err}</span>}
    </span>
  );
}
/** "+18185550036" -> "(818) 555-0036" */
const maskless = (e164: string) => { const d = e164.replace(/\D/g, "").slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e164; };

export type FlagKey = "suppressed" | "consent" | "approved" | "dnc";
const HINT_DNC_ON = "On the Do not call list. An admin removes it on the Do not call page.";
/** One lead flag as a switch. Saves at once (audit-logged on the server). Consent asks for a source; DNC asks to confirm and cannot be turned off here. */
export function FlagSwitch({ leadId, flag, on, canEdit, label, size = "sm", hideLabel }: { leadId: string; flag: FlagKey; on: boolean; canEdit: boolean; label?: string; size?: "sm" | "md"; hideLabel?: boolean }) {
  const [val, setVal] = useState(on); const [pending, start] = useTransition(); const [err, setErr] = useState<string | null>(null); const [ask, setAsk] = useState(false); const [src, setSrc] = useState("");
  const router = useRouter();
  useEffect(() => setVal(on), [on]);
  const name = label ?? (flag === "dnc" ? "DNC" : flag[0].toUpperCase() + flag.slice(1));
  const save = (next: boolean, consentSource?: string) => {
    const fd = new FormData(); fd.set("leadId", leadId);
    if (flag !== "dnc") { fd.set("flag", flag); fd.set("on", next ? "true" : "false"); if (consentSource) fd.set("consentSource", consentSource); }
    setVal(next);
    start(async () => { const r = await (flag === "dnc" ? dncLeadAction(fd) : flagAction(fd)); if (r.ok) { setErr(null); setAsk(false); router.refresh(); } else { setVal(!next); setErr(r.error); } });
  };
  const locked = flag === "dnc" && on;
  const title = !canEdit ? (flag === "dnc" ? "Your role cannot add numbers to Do not call" : "Your role cannot change lead flags") : locked ? HINT_DNC_ON : undefined;
  return (
    <span className={`relative inline-flex flex-col ${ask ? "z-30" : "z-[1]"}`}>
      <Switch on={val} label={name} hideLabel={hideLabel} size={size} danger={flag === "suppressed" || flag === "dnc"} disabled={!canEdit || locked} busy={pending} title={title ?? `${name}: ${val ? "on" : "off"}`}
        onChange={(next) => {
          if (flag === "consent" && next) { setAsk(true); return; }
          if (flag === "consent" && !next && !window.confirm("Remove consent for this lead?")) return;
          if (flag === "dnc" && !window.confirm("Add this number to the Do not call list? Reconnect will never call or text it again.")) return;
          save(next);
        }} />
      {ask && (
        <form className="absolute left-0 top-full z-20 mt-1 flex w-60 flex-col gap-2 rounded-rc-card border border-rc-border bg-rc-surface p-2.5 shadow-rc-pop" onSubmit={(e) => { e.preventDefault(); if (src.trim().length >= 2) save(true, src.trim()); }}>
          <label className="flex flex-col gap-1 text-xs text-rc-text-2">Where did consent come from?
            <input autoFocus value={src} onChange={(e) => setSrc(e.target.value)} required minLength={2} maxLength={120} placeholder="e.g. web form, Nov 2" className="h-8 rounded-[6px] border border-rc-border px-2 text-[13px] text-rc-text outline-none focus:ring-2 focus:ring-rc-ink" />
          </label>
          <span className="flex gap-1.5"><button type="submit" className={buttonClass("primary", "sm")}>Save consent</button><button type="button" onClick={() => setAsk(false)} className={buttonClass("ghost", "sm")}>Cancel</button></span>
        </form>
      )}
      {err && <span role="alert" className="max-w-[14rem] text-[11px] text-rc-danger-text">{err}</span>}
    </span>
  );
}

/** "Call…": pick the script (and the team phone in TEST mode), then place one call now. All dial gates still apply on the server. */
export function CallMenu({ leadId, mode, testNumbers, disabledReason, size = "sm", variant = "secondary", label = "Call", full, up, align = "right" }: {
  leadId: string; mode: "test" | "live"; testNumbers: string[]; disabledReason?: string; size?: "sm" | "md"; variant?: "primary" | "secondary"; label?: string; full?: boolean; up?: boolean; align?: "left" | "right";
}) {
  const [pending, start] = useTransition(); const [res, setRes] = useState<{ ok: boolean; text: string; callId?: string } | null>(null);
  const [script, setScript] = useState<"A" | "B">("A"); const ref = useRef<HTMLDetailsElement>(null); const router = useRouter();
  if (disabledReason) return <span title={disabledReason} className={`relative z-[1] ${full ? "flex-1" : ""}`}><button type="button" disabled className={buttonClass(variant, size, full ? "w-full" : "")}><Phone aria-hidden="true" />{label}</button></span>;
  return (
    <details ref={ref} className={`group relative z-[1] open:z-30 ${full ? "flex-1" : ""}`}>
      <summary className={buttonClass(variant, size, `list-none [&::-webkit-details-marker]:hidden ${full ? "w-full" : ""}`)}><Phone aria-hidden="true" />{label}<ChevronDown className="transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
      <form className={`absolute ${align === "left" ? "left-0" : "right-0"} z-30 flex w-[260px] flex-col gap-2.5 rounded-rc-card border border-rc-border bg-rc-surface p-3 text-left shadow-rc-pop ${up ? "bottom-full mb-1.5" : "mt-1.5"}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (mode === "live" && !window.confirm("This dials the real homeowner. Continue?")) return;
          const fd = new FormData(e.currentTarget); fd.set("leadId", leadId); fd.set("variant", script);
          start(async () => { const r = await callNowAction(fd); setRes(r.ok ? { ok: true, text: r.message ?? "Call placed.", callId: r.data?.callId } : { ok: false, text: r.error }); if (r.ok) router.refresh(); });
        }}>
        <span className="rc-label">Script</span>
        <span role="radiogroup" aria-label="Script" className="inline-flex rounded-rc-control border border-rc-border bg-rc-canvas p-[3px]">
          {(["A", "B"] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={script === v} onClick={() => setScript(v)} className={`h-7 flex-1 rounded-[6px] text-[13px] font-medium max-md:h-11 ${script === v ? "bg-rc-surface shadow-[0_0_0_1px_var(--rc-border)]" : "text-rc-text-2"}`}>Script {v}</button>)}
        </span>
        {mode === "test" ? (
          <label className="flex flex-col gap-1 text-xs text-rc-text-2">Team phone (TEST mode)
            <select name="testIndex" defaultValue="auto" className="h-8 rounded-[6px] border border-rc-border bg-rc-surface px-1.5 text-[13px] text-rc-text">
              <option value="auto">Auto</option>{testNumbers.map((n, i) => <option key={n + i} value={i}>{maskPhone(n)}</option>)}
            </select>
          </label>
        ) : <span className="rounded-[6px] bg-rc-danger-tint px-2 py-1.5 text-xs text-rc-danger-strong">LIVE: this dials the homeowner.</span>}
        <button type="submit" disabled={pending} className={buttonClass("primary", "sm")}>{pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Phone aria-hidden="true" />}Call now</button>
        {res && <span role={res.ok ? "status" : "alert"} className={`text-xs ${res.ok ? "text-rc-success-text" : "text-rc-danger-text"}`}>{res.text}{res.callId && <> · <Link href={`/calls/${res.callId}`} className="underline">Open call</Link></>}</span>}
      </form>
    </details>
  );
}

// ---------- selection + bulk bar ----------
type Sel = { ids: Set<string>; toggle: (id: string) => void; setMany: (ids: string[], on: boolean) => void; clear: () => void };
const SelCtx = createContext<Sel | null>(null);
/** Bulk call needs: this page's ids (to offer "all matching"), how many leads match the filters, the Leads URL filters, and the system line limit. */
export type BulkCallCtx = { pageIds: string[]; total: number; callable: number; query: string; systemLines: number };
const MAX_BULK = 2000;
export function Selection({ children, canSuppress, canDnc, bulkCall = null }: { children: ReactNode; canSuppress: boolean; canDnc: boolean; bulkCall?: BulkCallCtx | null }) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const sel: Sel = {
    ids, toggle: (id) => setIds((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
    setMany: (list, on) => setIds((s) => { const n = new Set(s); for (const id of list) { if (on) n.add(id); else n.delete(id); } return n; }), clear: () => setIds(new Set()),
  };
  return <SelCtx.Provider value={sel}>{children}<BulkBar canSuppress={canSuppress} canDnc={canDnc} bulkCall={bulkCall} /></SelCtx.Provider>;
}
const box = "relative z-[1] size-4 cursor-pointer accent-[var(--rc-ink)]";
export function RowCheck({ id, name }: { id: string; name: string }) {
  const s = useContext(SelCtx); if (!s) return null;
  return <input type="checkbox" aria-label={`Select ${name}`} checked={s.ids.has(id)} onChange={() => s.toggle(id)} className={box} />;
}
export function AllCheck({ ids }: { ids: string[] }) {
  const s = useContext(SelCtx); if (!s) return null;
  const all = ids.length > 0 && ids.every((i) => s.ids.has(i)); const some = ids.some((i) => s.ids.has(i));
  return <input type="checkbox" aria-label="Select all on this page" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={() => s.setMany(ids, !all)} className={box} />;
}
function BulkBar({ canSuppress, canDnc, bulkCall }: { canSuppress: boolean; canDnc: boolean; bulkCall: BulkCallCtx | null }) {
  const s = useContext(SelCtx)!; const [pending, start] = useTransition(); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const router = useRouter();
  const [all, setAll] = useState(false); const [pick, setPick] = useState<BulkPick | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null); const [custom, setCustom] = useState("");
  useEffect(() => { setSlot(document.getElementById(BULK_SLOT_ID)); }, []);
  const n = s.ids.size;
  const pageAll = !!bulkCall && bulkCall.pageIds.length > 0 && bulkCall.pageIds.every((i) => s.ids.has(i));
  useEffect(() => { if (n > 0) setMsg(null); if (!pageAll) setAll(false); }, [n, pageAll]);
  if (pick && bulkCall) return <BulkCallModal pick={pick} systemLines={bulkCall.systemLines} onClose={() => setPick(null)} />;
  if (n === 0 && !msg && !bulkCall && !canSuppress && !canDnc) return null;
  const total = bulkCall?.total ?? 0;
  const canAll = !!bulkCall && pageAll && total > n;
  // Nothing selected: Call one by one acts on every lead matching the filters.
  const allMode = all || (n === 0 && !!bulkCall);
  const callCount = allMode ? total : n;
  const tooMany = callCount > MAX_BULK;
  const go = (op: "suppress" | "dnc", confirmText: string) => {
    if (!window.confirm(confirmText)) return;
    const fd = new FormData(); fd.set("op", op); fd.set("ids", [...s.ids].join(","));
    start(async () => { const r = await bulkLeadsAction(fd); setMsg(r.ok ? { ok: true, text: r.message ?? "Done." } : { ok: false, text: r.error }); if (r.ok) { s.clear(); router.refresh(); } });
  };
  const perLead = n > 0 && !all; // Suppress / DNC act on picked rows only
  const label = n === 0 ? (msg ? null : <span className="text-rc-muted">No leads selected · <span className="rc-num">{total.toLocaleString("en-US")}</span> match</span>)
    : all ? <span className="font-medium">All <span className="rc-num">{total.toLocaleString("en-US")}</span> matching</span> : <span className="font-medium"><span className="rc-num">{n}</span> selected</span>;
  const callable = bulkCall?.callable ?? 0;
  const quick = (k: number) => { if (bulkCall && k >= 1) setPick({ query: bulkCall.query, limit: Math.min(k, MAX_BULK), count: Math.min(k, MAX_BULK, callable) }); };
  const customN = Number(custom); const customOk = Number.isInteger(customN) && customN >= 1 && customN <= MAX_BULK;
  const chip = "inline-flex h-7 items-center rounded-full border border-rc-border bg-rc-surface px-2.5 text-xs font-medium hover:bg-rc-canvas disabled:opacity-40 disabled:pointer-events-none";
  // Nothing ticked: quick picks call the next N callable leads in the table order, no ticking needed.
  const quickRow = bulkCall && n === 0 && callable > 0 ? (
    <div className="flex flex-wrap items-center gap-1.5 text-[13px]" role="group" aria-label="Call the next leads">
      <span className="text-rc-text-2">Call next</span>
      {[50, 100, 200].filter((k) => k < callable).map((k) => <button key={k} type="button" disabled={pending} onClick={() => quick(k)} className={chip}><span className="rc-num">{k}</span></button>)}
      <form onSubmit={(e) => { e.preventDefault(); if (customOk) quick(customN); }} className="inline-flex items-center gap-1">
        <input type="number" inputMode="numeric" min={1} max={MAX_BULK} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other" aria-label="Number of leads to call" className="h-7 w-[72px] rounded-full border border-rc-border bg-rc-surface px-2.5 text-xs outline-none focus:ring-2 focus:ring-rc-ink" />
        <button type="submit" disabled={pending || !customOk} className={chip}>Go</button>
      </form>
      <span className="text-xs text-rc-muted">of <span className="rc-num">{callable.toLocaleString("en-US")}</span> callable</span>
    </div>
  ) : null;
  const link = "text-[13px] text-rc-text-2 underline-offset-2 hover:text-rc-text hover:underline";
  const bar = (
    <div role="region" aria-label="Lead actions" className="flex max-w-full flex-wrap items-center gap-2 rounded-rc-control border border-rc-border bg-rc-surface py-1 pl-3 pr-1 text-[13px]">
      {label}
      {msg && <span role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-rc-success-text" : "text-rc-danger-text"}>{msg.text}</span>}
      {canAll && (all ? <button type="button" onClick={() => setAll(false)} className={link}>Only this page</button>
        : <button type="button" onClick={() => setAll(true)} className={link}>Select all <span className="rc-num">{total.toLocaleString("en-US")}</span> matching</button>)}
      {n > 0 && <button type="button" onClick={() => { s.clear(); setMsg(null); setAll(false); }} className={link}>Clear</button>}
      <span className="hidden h-5 w-px bg-rc-border sm:block" aria-hidden="true" />
      {canSuppress && <button type="button" disabled={pending || !perLead} title={perLead ? undefined : "Select leads on this page first"} onClick={() => go("suppress", `Suppress ${n} lead${n === 1 ? "" : "s"}? Campaigns will skip them until the flag is cleared.`)} className={buttonClass("ghost", "sm")}>Suppress</button>}
      {canDnc && <button type="button" disabled={pending || !perLead} title={perLead ? undefined : "Select leads on this page first"} onClick={() => go("dnc", `Add ${n} number${n === 1 ? "" : "s"} to Do not call? Reconnect will never call or text them again. Only an admin can remove them.`)} className={buttonClass("ghost", "sm", "text-rc-danger-text")}><Ban aria-hidden="true" />Add to DNC</button>}
      {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
      {bulkCall && <button type="button" disabled={pending || tooMany || callCount === 0} title={tooMany ? `Call one by one takes ${MAX_BULK.toLocaleString("en-US")} leads at most. Narrow the filters.` : n === 0 ? "Calls every lead that matches the filters, one after another" : undefined}
        onClick={() => setPick(allMode ? { query: bulkCall.query, count: total } : { ids: [...s.ids], count: n })}
        className={buttonClass("primary", "sm")}><PhoneOutgoing aria-hidden="true" />Call one by one<span className="rc-num opacity-80">{callCount.toLocaleString("en-US")}</span></button>}
    </div>
  );
  // Shown in the page header (next to Upload leads) when the page gives a slot; inline under the table otherwise.
  const both = <div className="flex max-w-full flex-col items-end gap-1.5">{bar}{quickRow}</div>;
  return slot ? createPortal(both, slot) : <div className="mt-3 flex justify-center">{both}</div>;
}
/** Where the Leads page wants the bulk bar: an element with this id in its header. */
const BULK_SLOT_ID = "leads-bulk-slot"; // same id as the slot in leads/page.tsx

/** Pill-shaped native select that submits its form on change (filters live in the URL). */
export function FilterSelect({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  const cur = options.find((o) => o.value === value)?.label ?? options[0]?.label;
  return (
    <label className="relative inline-flex h-9 items-center gap-1 rounded-rc-control border border-rc-border bg-rc-surface pl-3 pr-2 text-[13px] focus-within:ring-2 focus-within:ring-rc-ink hover:bg-rc-canvas">
      <span className="text-rc-text-2">{label}:</span><span className="font-medium">{cur}</span><ChevronDown className="size-3.5 text-rc-muted" aria-hidden="true" />
      <select name={name} defaultValue={value} aria-label={label} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="absolute inset-0 cursor-pointer opacity-0">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
