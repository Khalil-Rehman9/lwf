/** "Next step" column on Calls: what happens after this call, in a few words. Pure (tested). */
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "./time";
import { datePT } from "./format-pt";

type When = Date | string;
/** Short PT time relative to now: "3 PM" / "3:30 PM" today, "Wed 3 PM" within the next 6 days, "Nov 28" later or earlier. */
export function whenShortPT(v: When, now: Date = new Date()): string {
  const t = new Date(v);
  const clock = formatInTimeZone(t, PT, "m") === "0" ? formatInTimeZone(t, PT, "h a") : formatInTimeZone(t, PT, "h:mm a");
  if (datePT(t) === datePT(now)) return clock;
  const days = (t.getTime() - now.getTime()) / 86_400_000;
  if (days > 0 && days < 6) return `${formatInTimeZone(t, PT, "EEE")} ${clock}`;
  return formatInTimeZone(t, PT, "MMM d");
}

export type NextStepInput = {
  outcome: string | null; status: string;
  /** The booking this call made, if any. */ booking?: { startAt: When; status: string } | null;
  /** lead.next_call_at, only passed for the lead's most recent call (older calls must not show the lead's current plan). */ nextCallAt?: When | null;
  leadStatus?: string | null; smsHeld?: boolean; now?: Date;
};
const ACTIVE = ["queued", "dialing", "ringing", "in_progress"];

export function nextStep(x: NextStepInput): string {
  const now = x.now ?? new Date();
  const at = x.nextCallAt ? whenShortPT(x.nextCallAt, now) : null;
  if (!x.outcome) return ACTIVE.includes(x.status) ? "In progress" : "Waiting for result";
  switch (x.outcome) {
    case "booked": {
      const b = x.booking;
      if (!b) return "Booked with Tal";
      if (b.status === "done") return "Met Tal";
      if (b.status === "no_show") return "Missed Tal's call";
      if (b.status === "cancelled") return "Booking cancelled";
      return `Tal · ${whenShortPT(b.startAt, now)}`;
    }
    case "text_sent": return x.smsHeld ? "Text queued" : "Text sent";
    case "callback": return at ? `Call ${at}` : "Call back";
    case "declined": return "None";
    case "wrong_number": return "Removed";
    case "removed": return "On Do not call";
    default: // voicemail, no_answer, busy, failed, timed_out
      if (at) return `${x.outcome === "failed" || x.outcome === "timed_out" ? "Retry" : "Try"} ${at}`;
      if (x.leadStatus === "exhausted") return "No tries left";
      if (x.leadStatus && ["booked", "declined", "removed"].includes(x.leadStatus)) return "None";
      return "Retry later";
  }
}
