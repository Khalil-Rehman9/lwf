"use client";
/** Edit availability: paint the weekly half-hour grid (click or drag), edit the rules list, then save every change in one batch. */
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Loader2, Plus, X } from "lucide-react";
import {
  GRID_DAYS, WEEKDAYS, clock12, diffRules, gridTimes, hoursPerWeek, setWeekdayCells, sortRules, toMin, validateRule, weekdayCells, type DraftRule, type RuleInput, type RuleType,
} from "@/lib/availability-grid";
import { buttonClass } from "@/components/rc/button";
import { saveAvailabilityAction } from "@/app/actions/calendar";

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (d: string) => `${SHORT[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}, ${d.slice(0, 4)}`;
const HATCH = { background: "repeating-linear-gradient(45deg, var(--rc-border) 0 3px, var(--rc-canvas) 3px 6px)" };
const field = "h-9 w-full rounded-rc-control border border-rc-border bg-rc-surface px-2.5 text-[13px] text-rc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink";
let addSeq = 0;
const FULL_DAY = Array.from({ length: 48 }, (_, i) => i * 30);

export function AvailabilityEditor({ initial, canEdit }: { initial: DraftRule[]; canEdit: boolean }) {
  const router = useRouter();
  const [rules, setRules] = useState<DraftRule[]>(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // A new server copy (after Save) replaces the draft.
  const initialKey = JSON.stringify(initial);
  useEffect(() => { setRules(JSON.parse(initialKey) as DraftRule[]); }, [initialKey]);
  const times = useMemo(() => gridTimes(rules), [rules]);
  const cells = useMemo(() => new Map<number, Set<number>>(GRID_DAYS.map((wd) => [wd, weekdayCells(rules, wd, FULL_DAY)])), [rules]);
  const diff = useMemo(() => diffRules(initial, rules), [initial, rules]);
  const changes = diff.remove.length + diff.add.length;
  const hours = useMemo(() => hoursPerWeek(rules), [rules]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!changes) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [changes]);

  // ---- painting ----
  const paint = useRef<boolean | null>(null);
  const setCell = (wd: number, t: number, on: boolean) => setRules((rs) => {
    const cur = weekdayCells(rs, wd, FULL_DAY); if (cur.has(t) === on) return rs;
    const next = new Set(cur); if (on) next.add(t); else next.delete(t);
    return setWeekdayCells(rs, wd, next);
  });
  const cellAt = (x: number, y: number) => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-cell]");
    return el ? { wd: Number(el.dataset.wd), t: Number(el.dataset.t) } : null;
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canEdit || e.button !== 0) return; const c = cellAt(e.clientX, e.clientY); if (!c) return;
    e.preventDefault(); paint.current = !cells.get(c.wd)?.has(c.t); setCell(c.wd, c.t, paint.current); setMsg(null);
    setFocus([(GRID_DAYS as readonly number[]).indexOf(c.wd), times.indexOf(c.t)]);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => { if (paint.current == null) return; const c = cellAt(e.clientX, e.clientY); if (c) setCell(c.wd, c.t, paint.current); };
  useEffect(() => { const up = () => { paint.current = null; }; window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up); return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); }; }, []);

  // ---- keyboard (roving focus) ----
  const [focus, setFocus] = useState<[number, number]>([0, 0]);
  const gridRef = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const [c, r] = focus; let n: [number, number] | null = null;
    if (e.key === "ArrowRight") n = [Math.min(6, c + 1), r]; else if (e.key === "ArrowLeft") n = [Math.max(0, c - 1), r];
    else if (e.key === "ArrowDown") n = [c, Math.min(times.length - 1, r + 1)]; else if (e.key === "ArrowUp") n = [c, Math.max(0, r - 1)];
    else if ((e.key === " " || e.key === "Enter") && canEdit) { e.preventDefault(); const wd = GRID_DAYS[c]; setCell(wd, times[r], !cells.get(wd)?.has(times[r])); setMsg(null); return; }
    if (!n) return; e.preventDefault(); setFocus(n);
    gridRef.current?.querySelector<HTMLElement>(`[data-cell][data-wd="${GRID_DAYS[n[0]]}"][data-t="${times[n[1]]}"]`)?.focus();
  };

  // ---- add rule ----
  const [form, setForm] = useState({ kind: "weekday", weekday: "1", date: "", start: "09:00", end: "12:00", type: "open" as RuleType, note: "" });
  const [formErr, setFormErr] = useState<string | null>(null);
  const addRule = () => {
    const r: RuleInput = { weekday: form.kind === "date" ? null : Number(form.weekday), date: form.kind === "date" ? form.date || null : null, start: form.start, end: form.end, type: form.type, note: form.note.trim() || undefined };
    const err = validateRule(r); if (err) { setFormErr(err); return; }
    setFormErr(null); setMsg(null);
    setRules((rs) => [...rs, { key: `add-${++addSeq}`, id: null, weekday: r.weekday ?? null, date: r.date ?? null, start: r.start, end: r.end, type: r.type, note: r.note ?? null }]);
    setForm((f) => ({ ...f, note: "" }));
  };

  const save = () => start(async () => {
    const fd = new FormData(); fd.set("payload", JSON.stringify(diff));
    const r = await saveAvailabilityAction(fd);
    setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  });

  const sorted = sortRules(rules);
  return (
    <div className="flex flex-col gap-4">
      {/* Weekly grid */}
      <section aria-label="Weekly hours" className="rounded-rc-card border border-rc-border p-3.5">
        <div ref={gridRef} role="grid" aria-label="Weekly hours, Pacific time. Arrow keys move, Space toggles." aria-readonly={!canEdit} onKeyDown={onKey}
          onPointerDown={onDown} onPointerMove={onMove} className="grid touch-none select-none gap-x-1 gap-y-[3px]" style={{ gridTemplateColumns: `48px repeat(7, minmax(0, 1fr))` }}>
          <div role="row" className="contents">
            <div role="columnheader" aria-label="Time" />
            {GRID_DAYS.map((wd) => <div key={wd} role="columnheader" className="pb-1.5 text-center font-mono text-[11px] text-rc-muted">{SHORT[wd]}</div>)}
          </div>
          {times.map((t, ri) => (
            <div key={t} role="row" className="contents">
              <div role="rowheader" className="pr-1.5 text-right font-mono text-[11px] leading-[20px] text-rc-muted">{t % 60 === 0 ? clock12(t) : <span className="sr-only">{clock12(t)}</span>}</div>
              {GRID_DAYS.map((wd, ci) => {
                const on = !!cells.get(wd)?.has(t);
                return (
                  <button key={wd} type="button" role="gridcell" data-cell data-wd={wd} data-t={t} aria-selected={on} aria-label={`${WEEKDAYS[wd]} ${clock12(t)}, ${on ? "open" : "not available"}`}
                    tabIndex={focus[0] === ci && focus[1] === ri ? 0 : -1} onFocus={() => setFocus([ci, ri])}
                    className={`h-5 rounded-[4px] border transition-colors duration-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-1 ${on ? "border-rc-ink bg-rc-ink" : "border-rc-border bg-rc-subtle"} ${canEdit ? "cursor-pointer hover:border-rc-text-2" : "cursor-default"}`} />
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-[13px] text-rc-text-2">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[2px] bg-rc-ink" aria-hidden="true" />Reconnect can offer</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[2px] border border-rc-border bg-rc-subtle" aria-hidden="true" />Not available</span>
          <span className="rc-num ml-auto">{Number.isInteger(hours) ? hours : hours.toFixed(1)} hours a week</span>
        </div>
      </section>

      {/* Rules */}
      <section aria-label="Rules" className="overflow-hidden rounded-rc-card border border-rc-border">
        <header className="flex items-center gap-2 border-b border-rc-border px-3.5 py-3">
          <h2 className="m-0 text-base font-semibold">Rules <span className="rc-num text-xs font-normal text-rc-muted">{rules.length}</span></h2>
          <span className="ml-auto text-[13px] text-rc-muted">What Reconnect may offer</span>
        </header>
        {sorted.length === 0 ? <p className="m-0 px-3.5 py-6 text-center text-[13px] text-rc-muted">No rules: Reconnect has nothing to offer. Paint the grid or add a rule.</p> : (
          <ul className="m-0 max-h-[400px] list-none divide-y divide-rc-border-soft overflow-y-auto p-0">
            {sorted.map((r) => (
              <li key={r.key} className="flex animate-[rc-rise_.32s_var(--rc-ease-enter)_both] items-center gap-3 px-3.5 py-2.5">
                {r.type === "open"
                  ? <span className="inline-flex h-[22px] w-[60px] shrink-0 items-center justify-center rounded-[6px] bg-rc-ink font-mono text-[11px] font-semibold text-rc-on-ink">Open</span>
                  : <span className="inline-flex h-[22px] w-[60px] shrink-0 items-center justify-center rounded-[6px] border border-rc-border font-mono text-[11px] font-semibold text-rc-text-2" style={HATCH}>Blocked</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{r.weekday != null ? `Every ${WEEKDAYS[r.weekday]}` : dateLabel(r.date!)}{r.note ? <span className="text-rc-muted"> · {r.note}</span> : null}{!r.id && <span className="ml-1.5 rounded-[4px] bg-rc-warning-tint px-1 text-[11px] text-rc-warning-strong">new</span>}</span>
                  <span className="rc-num block text-xs text-rc-muted">{r.start}–{r.end} PT</span>
                </span>
                <span className="relative hidden h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-rc-track min-[480px]:block" title={`${r.start}–${r.end} of 24h`} aria-hidden="true">
                  <span className={`absolute inset-y-0 origin-left animate-[rc-grow-x_.48s_var(--rc-ease-inout)_both] rounded-full ${r.type === "open" ? "bg-rc-ink" : "bg-rc-border-strong"}`} style={{ left: `${(toMin(r.start) / 1440) * 100}%`, width: `${Math.max(2, ((toMin(r.end) - toMin(r.start)) / 1440) * 100)}%` }} />
                </span>
                {canEdit && <button type="button" onClick={() => { setRules((rs) => rs.filter((x) => x.key !== r.key)); setMsg(null); }} aria-label={`Remove rule ${r.weekday != null ? WEEKDAYS[r.weekday] : r.date} ${r.start} to ${r.end}`}
                  className="flex size-7 shrink-0 items-center justify-center rounded-rc-control text-rc-muted hover:bg-rc-canvas hover:text-rc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink"><X className="size-3.5" aria-hidden="true" /></button>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <details className="group border-t border-rc-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <span className="flex size-5 items-center justify-center rounded-[5px] bg-rc-ink text-rc-on-ink"><Plus className="size-3" aria-hidden="true" /></span>Add rule
              <ChevronDown className="ml-auto size-4 text-rc-muted transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="grid gap-2.5 px-3.5 pb-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1 text-[13px] text-rc-muted">Applies to
                <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={field}><option value="weekday">Weekday (repeats)</option><option value="date">One date</option></select></label>
              {form.kind === "weekday"
                ? <label className="flex flex-col gap-1 text-[13px] text-rc-muted">Weekday<select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: e.target.value })} className={field}>{GRID_DAYS.map((w) => <option key={w} value={w}>{WEEKDAYS[w]}</option>)}</select></label>
                : <label className="flex flex-col gap-1 text-[13px] text-rc-muted">Date<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={field} /></label>}
              <label className="flex flex-col gap-1 text-[13px] text-rc-muted">From (PT)<input type="time" step={1800} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className={field} /></label>
              <label className="flex flex-col gap-1 text-[13px] text-rc-muted">To (PT)<input type="time" step={1800} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className={field} /></label>
              <label className="flex flex-col gap-1 text-[13px] text-rc-muted">Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as RuleType })} className={field}><option value="open">Open</option><option value="blocked">Blocked</option></select></label>
              <label className="flex flex-col gap-1 text-[13px] text-rc-muted sm:col-span-2">Note<input value={form.note} maxLength={100} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Optional" className={field} /></label>
              <div className="flex items-end gap-2"><button type="button" onClick={addRule} className={buttonClass("primary", "md")}>Add rule</button>{formErr && <span role="alert" className="text-xs text-rc-danger-text">{formErr}</span>}</div>
            </div>
          </details>
        )}
        <p className="m-0 flex items-center gap-2.5 border-t border-rc-border px-3.5 py-3 text-sm" title="Always on; holidays come from the holiday table">
          <span className="flex size-4 items-center justify-center rounded-[4px] bg-rc-ink text-rc-on-ink" aria-hidden="true"><Check className="size-3" strokeWidth={2.5} /></span>US federal holidays are blocked automatically
        </p>
      </section>

      <div className="rounded-rc-card bg-rc-subtle px-4 py-3.5 text-[13px] text-rc-text-2">Bookings are 10 minutes. Reconnect only offers open slots and never books on US federal holidays.</div>

      {canEdit && (
        <div className="sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center gap-2.5 border-t border-rc-border bg-rc-surface px-5 py-3">
          <span role={msg && !msg.ok ? "alert" : "status"} className={`flex-1 text-[13px] ${msg ? (msg.ok ? "text-rc-success-text" : "text-rc-danger-text") : changes ? "font-medium text-rc-warning-text" : "text-rc-warning-text"}`}>
            {msg && !changes ? msg.text : msg && !msg.ok ? msg.text : changes ? `${changes} ${changes === 1 ? "change" : "changes"} not saved` : "No unsaved changes"}
          </span>
          <button type="button" disabled={!changes || pending} onClick={() => { setRules(initial); setMsg(null); }} className={buttonClass("secondary", "md")}>Discard</button>
          <button type="button" disabled={!changes || pending} onClick={save} aria-busy={pending} className={buttonClass("primary", "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}Save availability</button>
        </div>
      )}
    </div>
  );
}
