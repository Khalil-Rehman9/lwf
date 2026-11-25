/** Calendar drawers (URL-driven): booking, open slot, blocked range, Block time. Server-rendered content inside the client UrlDrawer. */
import Link from "next/link";
import { UrlDrawer } from "@/components/rc/drawer";
import { ActButton, ActForm } from "@/components/rc/action";
import { InfoBox, KeyValues, Pill } from "@/components/rc";
import { addRuleAction, blockSlotAction, bookManualAction, removeRuleAction } from "@/app/actions/calendar";
import type { BookingDetail } from "@/lib/read-calendar";
import { BookingActions, NoteForm, type OpenSlot } from "./booking-actions";

export const inputCls = "h-9 w-full rounded-rc-control border border-rc-border bg-rc-surface px-2.5 text-[13px] text-rc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink";
const lbl = "flex flex-col gap-1 text-[13px] text-rc-muted";

export function BookingStatusPill({ status }: { status: string }) {
  if (status === "confirmed") return <Pill tone="success">Confirmed</Pill>;
  if (status === "booked") return <Pill tone="warning">Not confirmed</Pill>;
  if (status === "moved") return <Pill tone="warning">Moved · not confirmed</Pill>;
  if (status === "no_show") return <Pill tone="danger">No-show</Pill>;
  if (status === "cancelled") return <Pill tone="neutral">Cancelled</Pill>;
  return <Pill tone="neutral">Done</Pill>;
}

export function BookingDrawer({ b, openSlots, canEdit }: { b: BookingDetail | null; openSlots: OpenSlot[]; canEdit: boolean }) {
  if (!b) return <UrlDrawer panel="booking" title="Booking not found"><p className="text-sm text-rc-muted">This booking no longer exists. It may have been removed.</p></UrlDrawer>;
  return (
    <UrlDrawer panel="booking" title={b.name} eyebrow={<span className="rc-num normal-case tracking-normal">{b.when}</span>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1"><div className="text-[15px] font-semibold">{b.name}</div><div className="text-xs text-rc-muted">{[b.city, b.address].filter(Boolean).join(" · ") || "No address"}</div></div>
          <BookingStatusPill status={b.status} />
        </div>
        <div className="flex flex-col gap-2">
          <KeyValues items={[
            ["When", <span key="w" className="rc-num">{b.when.replace(/ PT$/, "")} PT</span>],
            ["Booked by", b.bookedBy],
            ["Tal calls", <span key="p" className="rc-num">{b.phone ?? "—"}</span>],
          ]} />
          <InfoBox><span className="rc-label block">From the call</span><span className="mt-1 block text-rc-text">{b.summary ?? (b.callId ? "No summary for this call yet." : "Booked by hand, no call.")}</span></InfoBox>
          {b.notes && <InfoBox><span className="rc-label block">Note</span><span className="mt-1 block whitespace-pre-wrap break-words text-rc-text">{b.notes}</span></InfoBox>}
        </div>
        <BookingActions id={b.id} status={b.status} callId={b.callId} recording={b.hasRecording} openSlots={openSlots} canEdit={canEdit} />
        {canEdit && <details className="group"><summary className="cursor-pointer text-[13px] font-medium text-rc-text-2">Note{b.notes ? " · 1" : ""}</summary><div className="mt-2"><NoteForm id={b.id} note={b.notes} /></div></details>}
        {b.leadId && <Link href={`/leads/${b.leadId}`} className="text-[13px] text-rc-text-2 underline-offset-2 hover:underline">Open lead</Link>}
      </div>
    </UrlDrawer>
  );
}

export function SlotDrawer({ startAt, label, canEdit }: { startAt: string; label: string; canEdit: boolean }) {
  return (
    <UrlDrawer panel="slot" title="Open slot" eyebrow={<span className="rc-num normal-case tracking-normal">{label}</span>}>
      <div className="flex flex-col gap-5">
        <InfoBox>Reconnect can offer this 10-minute slot on calls. Book it by hand or block it.</InfoBox>
        {canEdit ? (
          <>
            <ActForm action={bookManualAction} fields={{ startAt }} submit="Book this slot" className="flex flex-col gap-2.5">
              <label className={lbl}>Who and why<input name="notes" maxLength={200} placeholder="Name and context" className={inputCls} /></label>
              <label className={lbl}>Lead ID (optional)<input name="leadId" className={inputCls} /></label>
            </ActForm>
            <ActForm action={blockSlotAction} fields={{ startAt }} submit="Block this slot" variant="secondary" className="flex flex-col gap-2.5 border-t border-rc-border pt-4">
              <label className={lbl}>Reason (optional)<input name="note" maxLength={100} className={inputCls} /></label>
            </ActForm>
          </>
        ) : <p className="text-[13px] text-rc-muted">Your role cannot change the calendar.</p>}
      </div>
    </UrlDrawer>
  );
}

export function RuleDrawer({ rule, canEdit }: { rule: { id: string; label: string; when: string; repeats: boolean } | null; canEdit: boolean }) {
  if (!rule) return <UrlDrawer panel="rule" title="Block not found"><p className="text-sm text-rc-muted">This block was removed.</p></UrlDrawer>;
  return (
    <UrlDrawer panel="rule" title={rule.label} eyebrow="Blocked time">
      <div className="flex flex-col gap-4">
        <KeyValues items={[["When", <span key="w" className="rc-num">{rule.when}</span>], ["Repeats", rule.repeats ? "Every week" : "Once"]]} />
        <InfoBox>Reconnect won&apos;t offer slots here.</InfoBox>
        {rule.repeats ? <Link href="/calendar/availability" className="text-[13px] font-medium underline-offset-2 hover:underline">Change weekly hours in Edit availability</Link>
          : canEdit && <ActButton action={removeRuleAction} fields={{ id: rule.id }} variant="danger" size="md" confirm="Remove this block? Reconnect may offer these times again.">Remove block</ActButton>}
      </div>
    </UrlDrawer>
  );
}

export function BlockTimeDrawer({ date, canEdit }: { date: string; canEdit: boolean }) {
  return (
    <UrlDrawer panel="block" title="Block time" eyebrow="Pacific time">
      {canEdit ? (
        <ActForm action={addRuleAction} fields={{ kind: "date", type: "blocked" }} submit="Block time" className="flex flex-col gap-3">
          <InfoBox>Reconnect won&apos;t offer slots in this range. Existing bookings stay. For weekly hours, use Edit availability.</InfoBox>
          <label className={lbl}>Date<input type="date" name="date" required defaultValue={date} className={inputCls} /></label>
          <div className="flex gap-2">
            <label className={`${lbl} flex-1`}>From<input type="time" name="start" required defaultValue="09:00" step={1800} className={inputCls} /></label>
            <label className={`${lbl} flex-1`}>To<input type="time" name="end" required defaultValue="12:00" step={1800} className={inputCls} /></label>
          </div>
          <label className={lbl}>Note<input name="note" maxLength={100} placeholder="Morning only, dentist…" className={inputCls} /></label>
        </ActForm>
      ) : <p className="text-[13px] text-rc-muted">Your role cannot change the calendar.</p>}
    </UrlDrawer>
  );
}
