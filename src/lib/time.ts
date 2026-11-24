import { formatInTimeZone, fromZonedTime, toZonedTime } from "date-fns-tz";
export const PT = "America/Los_Angeles";
export const fmtPT = (d: Date | string, pattern = "EEE MMM d, h:mm a") => formatInTimeZone(new Date(d), PT, pattern);
/** "2026-12-03" + "14:00" in PT -> UTC Date */
export const ptToUtc = (date: string, hhmm: string) => fromZonedTime(`${date}T${hhmm}:00`, PT);
export const ptParts = (d: Date, tz = PT) => { const z = toZonedTime(d, tz); return { date: formatInTimeZone(d, tz, "yyyy-MM-dd"), hour: z.getHours(), minute: z.getMinutes(), weekday: z.getDay() }; };
export const confirmationText = (d: Date) => `${formatInTimeZone(d, PT, "EEEE, MMMM d 'at' h:mm a")} Pacific`;
