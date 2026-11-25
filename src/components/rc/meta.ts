/** Visual meta for call outcomes, live states and lead eligibility (handoff v3 style guide + Calls board). Colours are tokens.css variables. */
import { Ban, CalendarCheck, Check, Clock, Hash, Hourglass, MessageSquare, PhoneOff, RotateCw, TriangleAlert, Voicemail, X, type LucideIcon } from "lucide-react";

export type Tint = { bg: string; fg: string };
const T = {
  success: { bg: "var(--rc-success-tint)", fg: "var(--rc-success-text)" },
  info: { bg: "var(--rc-info-tint)", fg: "var(--rc-info-text)" },
  warning: { bg: "var(--rc-warning-tint)", fg: "var(--rc-warning-strong)" },
  danger: { bg: "var(--rc-danger-tint)", fg: "var(--rc-danger-strong)" },
  neutral: { bg: "var(--rc-neutral-tint)", fg: "var(--rc-text-2)" },
} satisfies Record<string, Tint>;
export type ToneName = keyof typeof T;
export const TINTS: Record<ToneName, Tint> = T;

export type OutcomeKey = "booked" | "text_sent" | "callback" | "declined" | "voicemail" | "no_answer" | "busy" | "wrong_number" | "removed" | "failed" | "timed_out";
export type OutcomeMeta = { label: string; short: string; tone: ToneName; fill: string; icon: LucideIcon };
/** Order = summary bar and chip order. `fill` colours dots, bars and chart segments. */
export const OUTCOME_META: Record<OutcomeKey, OutcomeMeta> = {
  booked: { label: "Booked with Tal", short: "Booked", tone: "success", fill: "var(--rc-success)", icon: CalendarCheck },
  text_sent: { label: "Text sent", short: "Text sent", tone: "info", fill: "var(--rc-info)", icon: MessageSquare },
  callback: { label: "Call back", short: "Call back", tone: "warning", fill: "var(--rc-warning)", icon: RotateCw },
  voicemail: { label: "Voicemail", short: "Voicemail", tone: "neutral", fill: "#B9B6AF", icon: Voicemail },
  no_answer: { label: "No answer", short: "No answer", tone: "neutral", fill: "var(--rc-border-strong)", icon: Clock },
  busy: { label: "Busy", short: "Busy", tone: "neutral", fill: "var(--rc-dark-muted)", icon: PhoneOff },
  declined: { label: "Declined", short: "Declined", tone: "neutral", fill: "var(--rc-text-faint)", icon: X },
  wrong_number: { label: "Wrong number", short: "Wrong number", tone: "neutral", fill: "var(--rc-text-muted)", icon: Hash },
  removed: { label: "Do not call", short: "Do not call", tone: "danger", fill: "var(--rc-danger-text)", icon: Ban },
  failed: { label: "Failed", short: "Failed", tone: "danger", fill: "var(--rc-danger)", icon: TriangleAlert },
  timed_out: { label: "Timed out", short: "Timed out", tone: "neutral", fill: "var(--rc-text-faint)", icon: Hourglass },
};
export const OUTCOME_ORDER = Object.keys(OUTCOME_META) as OutcomeKey[];
export const isOutcome = (v: unknown): v is OutcomeKey => typeof v === "string" && v in OUTCOME_META;

export type EligibilityKey = "callable" | "dnc" | "suppressed" | "landline" | "no_consent" | "not_approved" | "cooldown" | "max_attempts" | "booked" | "invalid_phone";
export const ELIGIBILITY_META: Record<EligibilityKey, { label: string; border: string; fg: string; icon?: LucideIcon }> = {
  callable: { label: "Callable", border: "#BFE0CB", fg: "var(--rc-success-text)", icon: Check },
  dnc: { label: "DNC", border: "#F1C9C9", fg: "var(--rc-danger-text)", icon: Ban },
  suppressed: { label: "Suppressed", border: "#F0D7B8", fg: "var(--rc-warning-text)" },
  booked: { label: "Booked", border: "#BFE0CB", fg: "var(--rc-success-text)", icon: CalendarCheck },
  landline: { label: "Landline", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
  no_consent: { label: "No consent", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
  not_approved: { label: "Not approved", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
  cooldown: { label: "Cooldown", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
  max_attempts: { label: "Max attempts", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
  invalid_phone: { label: "Bad number", border: "var(--rc-border)", fg: "var(--rc-text-2)" },
};

export const QA_LABELS = { max_two_pushes: "Max two pushes", no_rates_quoted: "No rates quoted", identified_as_ai: "Said it is an AI", banned_words_absent: "No banned words" } as const;
