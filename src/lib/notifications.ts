/** Bell list: built from the numbers the shell and Health already compute. Pure, so the header and tests share it. No phone numbers: only counts and server-made alert text. */
export type Notice = { id: string; tone: "danger" | "warning" | "info"; title: string; detail?: string; href: string };
export type NoticeInput = {
  killSwitch: boolean; smsHeld: number; callbacksDue: number;
  /** null for roles without Health access (viewer) or when Health could not load. */
  health: null | { alerts: { code: string; message: string }[]; errors24h: { callsFailed: number; callsTimedOut: number; smsFailed: number } };
};

const ALERT_LINK: Record<string, string> = { stale_calls: "/" };
const ALERT_TONE: Record<string, Notice["tone"]> = { eleven_credits: "danger", webhook_silent: "danger", dispatcher_not_running: "danger", cron_failed: "danger", no_elevenlabs_webhook: "warning", eleven_credits_low: "warning", stale_calls: "warning" };
const ALERT_TITLE: Record<string, string> = {
  eleven_credits: "ElevenLabs credits used up", eleven_credits_low: "ElevenLabs credits running low", webhook_silent: "Webhooks are late",
  no_elevenlabs_webhook: "ElevenLabs webhook not seen", stale_calls: "Stuck calls", dispatcher_not_running: "Dialer not running", cron_failed: "A background job failed",
};
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

export function buildNotices(i: NoticeInput): Notice[] {
  const out: Notice[] = [];
  if (i.killSwitch) out.push({ id: "kill_switch", tone: "info", title: "Kill switch is on", detail: "No calls or texts go out.", href: "/settings#set-safety" });
  const h = i.health;
  if (h) {
    for (const a of h.alerts.filter((x) => x.code.startsWith("eleven_credits"))) out.push({ id: a.code, tone: ALERT_TONE[a.code], title: ALERT_TITLE[a.code], detail: a.message, href: "/health" });
    const e = h.errors24h; const failed = e.callsFailed + e.callsTimedOut;
    if (failed > 0) out.push({ id: "calls_failed_24h", tone: "danger", title: `${n(failed, "call")} failed in the last 24 hours`, href: `/calls?range=today&outcome=${e.callsFailed > 0 ? "failed" : "timed_out"}` });
    if (e.smsFailed > 0) out.push({ id: "sms_failed_24h", tone: "warning", title: `${n(e.smsFailed, "text")} failed in the last 24 hours`, href: "/health" });
    for (const a of h.alerts.filter((x) => !x.code.startsWith("eleven_credits"))) out.push({ id: `${a.code}:${a.message.slice(0, 40)}`, tone: ALERT_TONE[a.code] ?? "warning", title: ALERT_TITLE[a.code] ?? "Needs a look", detail: a.message, href: ALERT_LINK[a.code] ?? "/health" });
  }
  if (i.smsHeld > 0) out.push({ id: "sms_held", tone: "warning", title: `${n(i.smsHeld, "text")} held, not sent`, detail: "Texts are queued while SMS sending is off.", href: "/settings#set-safety" });
  if (i.callbacksDue > 0) out.push({ id: "callbacks_due", tone: "info", title: `${n(i.callbacksDue, "call back")} due`, detail: "Homeowners asked to be called back.", href: "/queue?state=callback" });
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return out.map((x, k) => ({ x, k })).sort((a, b) => rank[a.x.tone] - rank[b.x.tone] || a.k - b.k).map(({ x }) => x);
}
