"use client";
/** Booking actions shared by the Calendar drawer and the Tal sheet: Confirm, Move (to an open slot), Open call / Listen, Mark no-show, Mark done, Cancel booking. Server actions do the permission check. */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ActButton, ActForm } from "@/components/rc/action";
import { buttonClass } from "@/components/rc/button";
import { bookingOpAction } from "@/app/actions/calendar";

export type OpenSlot = { startAt: string; label: string };
const big = "h-10 w-full min-w-0 text-sm";

export function BookingActions({ id, status, callId, recording, openSlots, canEdit, mobile }: {
  id: string; status: string; callId: string | null; recording: boolean; openSlots: OpenSlot[]; canEdit: boolean; mobile?: boolean;
}) {
  const [moving, setMoving] = useState(false); const [listen, setListen] = useState(false);
  const active = status === "booked" || status === "confirmed" || status === "moved";
  const confirmable = status === "booked" || status === "moved";
  const reason = canEdit ? undefined : "Your role cannot change bookings";
  const third: ReactNode = mobile
    ? <button type="button" disabled={!callId || !recording} title={!recording ? "No recording for this booking" : undefined} aria-expanded={listen} onClick={() => setListen((v) => !v)} className={buttonClass("secondary", "md", big)}>Listen</button>
    : callId ? <Link href={`/calls/${callId}`} className={buttonClass("secondary", "md", big)}>Open call</Link>
      : <span aria-disabled="true" title="Booked by hand, no call" className={buttonClass("secondary", "md", big)}>Open call</span>;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2 [&>span]:flex [&>span]:min-w-0 [&>span]:flex-col">
        {confirmable
          ? <ActButton action={bookingOpAction} fields={{ id, op: "confirm" }} variant="primary" size="md" className={`${big} w-full`} disabled={!canEdit} title={reason}>Confirm</ActButton>
          : <span aria-disabled="true" className={buttonClass("primary", "md", `${big} w-full`)}>{status === "confirmed" ? "Confirmed" : "Closed"}</span>}
        {active && <button type="button" disabled={!canEdit} title={reason} aria-expanded={moving} onClick={() => setMoving((v) => !v)} className={buttonClass("secondary", "md", big)}>Move</button>}
        {third}
      </div>
      {moving && (
        <ActForm action={bookingOpAction} fields={{ id, op: "move" }} submit="Move booking" className="flex flex-col gap-2 rounded-[10px] border border-rc-border p-3" onDone={(ok) => ok && setMoving(false)}>
          <label className="flex flex-col gap-1 text-[13px] text-rc-muted">Move to an open slot (PT)
            <select name="newStart" required defaultValue="" className="h-9 rounded-rc-control border border-rc-border bg-rc-surface px-2 text-[13px] text-rc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink">
              <option value="" disabled>{openSlots.length ? "Choose a slot" : "No open slots in the next 2 weeks"}</option>
              {openSlots.map((o) => <option key={o.startAt} value={o.startAt}>{o.label}</option>)}
            </select>
          </label>
        </ActForm>
      )}
      {listen && callId && <audio controls autoPlay src={`/api/calls/${callId}/recording`} className="w-full" aria-label="Call recording">Your browser cannot play this recording.</audio>}
      {active && canEdit && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
          <ActButton action={bookingOpAction} fields={{ id, op: "no_show" }} variant="ghost" confirm="Mark this booking as a no-show?">Mark no-show</ActButton>
          <ActButton action={bookingOpAction} fields={{ id, op: "done" }} variant="ghost">Mark done</ActButton>
          <ActButton action={bookingOpAction} fields={{ id, op: "cancel" }} variant="ghost" className="!text-rc-danger-text" confirm="Cancel this booking? The slot opens again for Reconnect.">Cancel booking</ActButton>
        </div>
      )}
    </div>
  );
}

/** Booking note (kept from the old calendar). */
export function NoteForm({ id, note }: { id: string; note: string | null }) {
  return (
    <ActForm action={bookingOpAction} fields={{ id, op: "note" }} submit="Save note" variant="secondary" className="flex flex-col gap-2">
      <textarea name="note" rows={2} defaultValue={note ?? ""} maxLength={2000} aria-label="Note" placeholder="Add a note for Tal"
        className="rounded-rc-control border border-rc-border bg-rc-surface px-2.5 py-2 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink" />
    </ActForm>
  );
}
