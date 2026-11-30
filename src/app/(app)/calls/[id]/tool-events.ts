/** Tool calls -> transcript events and the Events list on Call detail. Pure; numbers are masked before anything is shown. */
import { maskPhone } from "@/lib/mask";
import { stampPT } from "@/lib/format-pt";

export type RawTool = { id: string; name: string; args: unknown; result: unknown; at: string };
export type ToolEventView = { id: string; name: string; atSec: number | null; detail?: string; tone?: "default" | "warning" | "danger" };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const when = (v: unknown) => { const d = typeof v === "string" ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? stampPT(d) : null; };

export function toolEvent(t: RawTool, answeredAt: string | null, smsEnabled: boolean): ToolEventView {
  const a = obj(t.args); const r = obj(t.result);
  const atSec = answeredAt ? Math.max(0, Math.round((new Date(t.at).getTime() - new Date(answeredAt).getTime()) / 1000)) : null;
  const failed = r.ok === false || typeof r.error === "string";
  const base = { id: t.id, name: t.name, atSec };
  if (failed) return { ...base, detail: `failed${typeof r.error === "string" ? ` · ${String(r.error).replace(/_/g, " ")}` : ""}`, tone: "danger" };
  switch (t.name) {
    case "capture_mobile_number": return { ...base, detail: a.number === "called" ? "number called" : typeof a.number === "string" ? maskPhone(a.number) : undefined };
    case "send_sms_summary": {
      const st = typeof r.status === "string" ? r.status : null;
      if (!smsEnabled || st === "queued" || st === "logged_only" || r.held === true) return { ...base, detail: "queued · SMS off", tone: "warning" };
      return { ...base, detail: st ?? "sent" };
    }
    case "book_appointment": return { ...base, detail: when(a.slot) ?? undefined };
    case "schedule_callback": return { ...base, detail: when(a.datetime) ?? undefined };
    case "end_call": return { ...base, detail: "ended by Reconnect" };
    default: return base;
  }
}

/** Human label for the Events list. */
export const EVENT_LABEL: Record<string, string> = {
  capture_mobile_number: "Mobile captured", send_sms_summary: "SMS summary", book_appointment: "Appointment booked", schedule_callback: "Call back scheduled",
  add_to_dnc: "Added to Do not call", end_call: "Call ended by Reconnect", log_call_end: "Call end logged",
};
