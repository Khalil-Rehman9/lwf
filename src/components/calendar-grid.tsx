"use client";
import { useState } from "react";
import { ActionForm } from "./action-form";
import { Badge, Card, Label, inputCls } from "./ui";
import { human, type Tone } from "./format";
import { bookingOpAction, bookManualAction, blockSlotAction, unblockSlotAction } from "@/app/actions/calendar";

export type GridSlot = {
  startAt: string; date: string; time: string; label: string; status: "open" | "booked" | "confirmed" | "blocked"; past: boolean; blockedBy: "rule" | "holiday" | null;
  booking: { id: string; status: string; notes: string | null; leadId: string | null; leadName: string | null; phone: string | null; createdBy: string } | null;
};
export type GridDay = { date: string; label: string; today: boolean };
export type OpenOption = { startAt: string; label: string };

const CELL: Record<GridSlot["status"], string> = {
  open: "border-c-open-bd bg-c-open-bg text-c-open-fg", booked: "border-brand bg-c-book-bg text-br-fg",
  confirmed: "border-c-conf-bg bg-c-conf-bg text-white", blocked: "border-border bg-c-blk-bg text-muted",
};
const TONE: Record<GridSlot["status"], Tone> = { open: "good", booked: "brand", confirmed: "good", blocked: "neutral" };

export function CalendarGrid({ days, times, slots, openOptions, canEdit }: { days: GridDay[]; times: string[]; slots: GridSlot[]; openOptions: OpenOption[]; canEdit: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const by = new Map(slots.map((s) => [`${s.date}|${s.time}`, s]));
  const cur = slots.find((s) => s.startAt === sel) ?? null;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="overflow-x-auto rounded-card border border-border bg-card shadow-card">
        <table className="bare w-full min-w-[640px] table-fixed text-xs" aria-label="Week calendar, Pacific time">
          <thead><tr><th className="w-14 border-b border-border bg-card-muted px-2 py-2 text-left font-medium text-muted">PT</th>
            {days.map((d) => <th key={d.date} scope="col" className={`border-b border-border px-1 py-2 text-center font-medium ${d.today ? "bg-br-bg font-semibold text-br-fg" : "bg-card-muted text-muted"}`}>{d.label}</th>)}</tr></thead>
          <tbody>
            {times.map((t) => (
              <tr key={t}>
                <th scope="row" className="border-b border-border px-2 py-1 text-left font-normal tabular-nums text-muted">{t}</th>
                {days.map((d) => {
                  const s = by.get(`${d.date}|${t}`);
                  return (
                    <td key={d.date} className="border-b border-border p-0.5">
                      {s ? (
                        <button type="button" onClick={() => setSel(s.startAt)} aria-pressed={sel === s.startAt} aria-label={`${s.label}, ${s.status}${s.booking?.leadName ? `, ${s.booking.leadName}` : ""}`}
                          className={`block h-[30px] w-full truncate rounded-lg border px-1.5 text-left leading-[28px] transition-[transform,box-shadow] hover:-translate-y-px hover:shadow-[0_4px_10px_rgba(16,24,40,.12)] ${CELL[s.status]} ${s.past ? "opacity-60" : ""} ${sel === s.startAt ? "shadow-[0_0_0_2px_var(--text)]" : ""}`}>
                          {s.status === "open" ? "Open" : s.booking ? (s.booking.leadName ?? "Booked") : s.blockedBy === "holiday" ? "Holiday" : "Blocked"}
                        </button>
                      ) : <span className="block h-8" />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-3 border-t border-border px-3 py-2 text-xs text-muted">
          {(["open", "booked", "confirmed", "blocked"] as const).map((k) => <span key={k} className="flex items-center gap-1"><span className={`inline-block h-3 w-3 rounded-[4px] border ${CELL[k].split(" ").slice(0, 2).join(" ")}`} />{human(k)}</span>)}
        </div>
      </div>
      <aside aria-label="Slot details" className="lg:sticky lg:top-20 lg:self-start">
        {!cur ? <Card title="Slot"><p className="text-sm text-muted">Click a slot to see details and actions.</p></Card> : (
          <Card title={cur.label} actions={<Badge tone={TONE[cur.status]}>{human(cur.status)}</Badge>}>
            {cur.booking ? (
              <div className="flex flex-col gap-3 text-sm">
                <div><div className="font-medium">{cur.booking.leadName ?? "Manual booking"}</div><div className="text-xs text-muted">{cur.booking.phone ?? "No phone"} · booked by {cur.booking.createdBy === "agent" ? "Reconnect" : "a person"}</div></div>
                {cur.booking.notes && <p className="rounded bg-card-muted px-2 py-1 text-xs">{cur.booking.notes}</p>}
                {canEdit && (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {cur.booking.status === "booked" || cur.booking.status === "moved" ? <Op id={cur.booking.id} op="confirm" label="Confirm" variant="primary" /> : null}
                      <Op id={cur.booking.id} op="done" label="Done" /><Op id={cur.booking.id} op="no_show" label="No-show" confirm="Mark as no-show?" />
                      <Op id={cur.booking.id} op="cancel" label="Cancel" variant="danger" confirm="Cancel this booking? The slot reopens." />
                    </div>
                    <ActionForm action={bookingOpAction} submit="Move" className="flex flex-wrap items-end gap-2" confirm="Move this booking to the chosen slot?">
                      <input type="hidden" name="id" value={cur.booking.id} /><input type="hidden" name="op" value="move" />
                      <Label>Move to<select name="newStart" required className={`${inputCls} w-44`}><option value="">Choose an open slot</option>{openOptions.map((o) => <option key={o.startAt} value={o.startAt}>{o.label}</option>)}</select></Label>
                    </ActionForm>
                    <ActionForm action={bookingOpAction} submit="Save note" className="flex flex-col items-start gap-2" key={cur.booking.id}>
                      <input type="hidden" name="id" value={cur.booking.id} /><input type="hidden" name="op" value="note" />
                      <Label className="w-full">Note<textarea name="note" rows={2} defaultValue={cur.booking.notes ?? ""} className={inputCls} /></Label>
                    </ActionForm>
                  </>
                )}
              </div>
            ) : cur.status === "open" ? (
              cur.past ? <p className="text-sm text-muted">This slot is in the past.</p> : canEdit ? (
                <div className="flex flex-col gap-3">
                  <ActionForm action={bookManualAction} submit="Book manually" variant="primary" className="flex flex-col items-start gap-2" resetOnSuccess key={`b${cur.startAt}`}>
                    <input type="hidden" name="startAt" value={cur.startAt} />
                    <Label className="w-full">Who / notes<input name="notes" maxLength={200} placeholder="Name and context" className={inputCls} /></Label>
                    <Label className="w-full">Lead ID (optional)<input name="leadId" className={inputCls} /></Label>
                  </ActionForm>
                  <ActionForm action={blockSlotAction} submit="Block this slot" className="flex flex-col items-start gap-2" resetOnSuccess key={`k${cur.startAt}`}>
                    <input type="hidden" name="startAt" value={cur.startAt} />
                    <Label className="w-full">Reason (optional)<input name="note" maxLength={100} className={inputCls} /></Label>
                  </ActionForm>
                </div>
              ) : <p className="text-sm text-muted">Open for Reconnect to offer.</p>
            ) : (
              <div className="flex flex-col gap-2 text-sm">
                <p className="text-muted">{cur.blockedBy === "holiday" ? "Holiday: blocked automatically." : "Blocked, so Reconnect will not offer it."}</p>
                {canEdit && !cur.past && cur.blockedBy !== "holiday" && (
                  <ActionForm action={unblockSlotAction} submit="Unblock" key={`u${cur.startAt}`}><input type="hidden" name="startAt" value={cur.startAt} /></ActionForm>
                )}
              </div>
            )}
          </Card>
        )}
      </aside>
    </div>
  );
}
function Op({ id, op, label, variant, confirm }: { id: string; op: string; label: string; variant?: "primary" | "danger"; confirm?: string }) {
  return <ActionForm action={bookingOpAction} submit={label} variant={variant} confirm={confirm} className="inline-flex flex-col"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} /></ActionForm>;
}
