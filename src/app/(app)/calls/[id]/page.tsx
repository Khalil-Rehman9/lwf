import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Ban, ChevronLeft, ChevronRight, Clock, Home, MoreHorizontal, RotateCw } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { calendarData, getCallDetail } from "@/lib/queries";
import { clockPT, mmss, moneyShort, stampPT } from "@/lib/format-pt";
import { openPanelHref, readPanel } from "@/lib/panel-url";
import { KeyValues, OutcomeBadge, PanelSection, QA_LABELS, QaList, ScriptStepper, buttonClass } from "@/components/rc";
import { ActButton, ActForm } from "@/components/rc/action";
import { UrlDrawer } from "@/components/rc/drawer";
import { PlaybackProvider } from "@/components/rc/playback";
import { WaveformPlayer } from "@/components/rc/player";
import { Transcript } from "@/components/rc/transcript";
import { reingestAction, refetchRecordingAction } from "@/app/actions/calls";
import { dncLeadAction } from "@/app/actions/leads";
import { bookingOpAction } from "@/app/actions/calendar";
import { EVENT_LABEL, toolEvent } from "./tool-events";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const SOURCE: Record<string, string> = { campaign: "Campaign", call_now: "Call now", call_me: "Call me (test)", seed: "Seeded demo" };
const ENDED_BY: Record<string, string> = { agent: "Reconnect", user: "Homeowner", system: "System", timeout: "Time limit" };
const human = (v: string | null | undefined) => (v ? v.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : null);
const pct = (v: number | null | undefined) => (v == null ? null : `${Math.round(v * (v <= 1.5 ? 100 : 1))}%`);

export default async function CallDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const path = `/calls/${id}`;
  let c: Awaited<ReturnType<typeof getCallDetail>>;
  try { c = await getCallDetail(s, id); } catch { return <div role="alert" className="rounded-rc-card bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load this call. Refresh the page.</div>; }
  if (!c) notFound();
  const settings = await getSettings().catch(() => null);
  const smsOn = settings?.smsEnabled ?? false;
  const { panel } = readPanel(sp);
  const manage = can(s.role, "calls_manage"); const canBook = can(s.role, "booking_manage"); const canDnc = can(s.role, "dnc_add");
  const a = (c.analysis ?? {}) as Record<string, unknown>; const val = (k: string) => (a[k] == null || a[k] === "" ? null : String(a[k]));
  const tools = c.toolCalls.map((t) => toolEvent(t, c.meta.answeredAt, smsOn));
  const qa = (c.qaChecks ?? null) as Record<string, { pass: boolean; evidence?: string }> | null;
  const qaKeys = Object.keys(QA_LABELS) as (keyof typeof QA_LABELS)[];
  const qaPassed = qa ? qaKeys.filter((k) => qa[k]?.pass).length : 0;
  const booking = c.bookings[0] ?? null;
  const toConfirm = booking && (booking.status === "booked" || booking.status === "moved");
  const recSrc = c.hasRecording && can(s.role, "recordings") ? `/api/calls/${c.id}/recording` : null;
  const len = c.lengthSec ?? 0;
  const openSlots = panel === "move" && booking ? (await calendarData(s, new Date(), 14).catch(() => null))?.slots.filter((x) => x.status === "open" && !x.past) ?? [] : [];
  const sms = c.texts.filter((t) => t.direction === "out");
  const smsText = sms.length === 0 ? null : sms.some((t) => t.status === "queued" || t.status === "logged_only") ? (smsOn ? "Queued" : "Queued · SMS off") : human(sms[sms.length - 1].status);
  const events: { key: string; label: string; at: string; dot: string }[] = [
    ...(c.meta.answeredAt ? [{ key: "answered", label: "Answered", at: clockPT(c.meta.answeredAt), dot: "#fff" }] : []),
    ...tools.map((t) => ({ key: t.id, label: t.name === "send_sms_summary" && t.tone === "warning" ? "SMS summary queued" : EVENT_LABEL[t.name] ?? t.name, at: t.atSec != null ? mmss(t.atSec) : "", dot: t.tone === "danger" ? "var(--rc-danger)" : t.tone === "warning" ? "var(--rc-warning)" : t.name === "book_appointment" ? "var(--rc-success)" : t.name === "end_call" ? "var(--rc-text-faint)" : "#fff" })),
    ...(c.meta.endedAt && !tools.some((t) => t.name === "end_call") ? [{ key: "ended", label: `Call ended${c.meta.endedBy ? ` by ${ENDED_BY[c.meta.endedBy] ?? human(c.meta.endedBy)}` : ""}`, at: len ? mmss(len) : clockPT(c.meta.endedAt), dot: "var(--rc-text-faint)" }] : []),
  ];
  const extras = ([["Use case", "use_case"], ["Callback note", "callback_note"], ["Summary line", "summary_line"]] as const).filter(([, k]) => val(k));

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <Link href="/calls" className="inline-flex items-center gap-1 self-start text-[13px] text-rc-muted no-underline hover:text-rc-text"><ChevronLeft className="size-3.5" aria-hidden="true" />Calls</Link>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">{c.homeowner}</h1>
          <OutcomeBadge outcome={c.outcome} status={c.status} />
          {c.seeded && <span className="rounded-[6px] bg-rc-info-tint px-2 py-0.5 text-xs text-rc-info-text">Seeded demo</span>}
          {c.mode === "test" && <span className="rounded-[6px] border border-dashed border-rc-warning px-2 py-0.5 font-mono text-[11px] text-rc-warning-text">TEST</span>}
        </div>
        <p className="rc-num m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-rc-muted">
          <span>{c.lead.city}, {c.lead.state} {c.lead.zip}</span><span>{mmss(len)}</span><span>Script {c.variant}</span>
          {c.meta.startedAt && <span>{stampPT(c.meta.startedAt)}</span>}{c.meta.agentVersion && <span>Agent {c.meta.agentVersion.split(" ").pop()}</span>}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Link href={`/leads/${c.lead.id}`} className={buttonClass("secondary", "sm")}><Home aria-hidden="true" />Open lead</Link>
          {manage && <ActButton action={reingestAction} fields={{ id: c.id }} icon={<RotateCw aria-hidden="true" />}>Re-ingest</ActButton>}
          {canDnc && c.lead.status !== "removed" && <ActButton action={dncLeadAction} fields={{ leadId: c.lead.id }} variant="danger" icon={<Ban aria-hidden="true" />} confirm={`Add ${c.homeowner} to Do not call? Reconnect will never call this number again.`}>Add to DNC</ActButton>}
          {manage && (
            <details className="group relative">
              <summary aria-label="More actions" className={buttonClass("secondary", "sm", "!px-0 size-[30px] list-none [&::-webkit-details-marker]:hidden")}><MoreHorizontal aria-hidden="true" /></summary>
              <div className="absolute left-0 z-30 mt-1.5 w-56 rounded-rc-card border border-rc-border bg-rc-surface p-2 shadow-rc-pop">
                <ActButton action={refetchRecordingAction} fields={{ id: c.id }} variant="ghost" className="w-full !justify-start">Re-fetch recording</ActButton>
              </div>
            </details>
          )}
        </div>
      </div>

      <div className="grid gap-4 min-[1720px]:grid-cols-[minmax(0,1fr)_380px] min-[1720px]:items-start">
        <PlaybackProvider src={recSrc} durationSec={len}>
          <div className="flex min-w-0 flex-col gap-4">
            {/* Recording */}
            <section aria-label="Recording" className="flex flex-col gap-2.5 rounded-rc-card border border-rc-border bg-rc-row-hover px-4 py-3.5">
              {len > 0 ? <WaveformPlayer seed={c.id} markers={c.steps} /> : <span className="text-[13px] text-rc-muted">Nobody picked up, so there is nothing to play.</span>}
              {len > 0 && !c.hasRecording && <span className="text-xs text-rc-muted">No recording yet.{manage ? " Try Re-fetch recording in the ⋯ menu." : ""}</span>}
              {len === 0 && c.furthestStep >= 0 && <ScriptStepper step={c.furthestStep} live={c.live} compact />}
            </section>
            <Transcript turns={c.transcript} tools={tools} live={c.live} />
          </div>
        </PlaybackProvider>

        <div className="flex min-w-0 flex-col gap-4">
          {/* Summary (dark) */}
          <section aria-label="Summary" className="flex flex-col gap-3.5 rounded-rc-card bg-rc-dark px-4 py-4 text-rc-dark-text">
            <div className="flex items-center justify-between"><h2 className="m-0 text-base font-semibold text-white">Summary</h2><span className="font-mono text-[11px] uppercase text-rc-dark-muted">AI{c.meta.agentVersion ? ` · ${c.meta.agentVersion.split(" ").pop()}` : ""}</span></div>
            <p className="m-0 text-sm leading-relaxed">{val("summary") ?? (c.live ? "The summary arrives after the call ends." : "No summary for this call.")}</p>
            {booking && (
              <div className="flex flex-col gap-2.5 rounded-[12px] bg-rc-dark-2 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="rc-label !text-rc-dark-muted">Booking</span>
                  {toConfirm ? <span className="inline-flex items-center gap-1 rounded-full border border-[#7A5A1E] px-2 py-0.5 text-[11px] text-[#F0C46C]"><Clock className="size-3" aria-hidden="true" />Not confirmed</span>
                    : <span className="rounded-full border border-rc-dark-border px-2 py-0.5 text-[11px] text-rc-dark-muted">{human(booking.status)}</span>}
                </div>
                <div className="rc-num text-[22px] font-medium text-white">{stampPT(booking.startAt).replace(", ", " · ")}</div>
                <div className="text-xs text-rc-dark-muted">10 min with Tal · calls <span className="rc-num">{val("mobile_number") ?? c.lead.phone}</span></div>
                {canBook && toConfirm && (
                  <div className="grid grid-cols-2 gap-2">
                    <ActButton action={bookingOpAction} fields={{ id: booking.id, op: "confirm" }} variant="secondary" size="md" className="w-full !border-0" dark>Confirm</ActButton>
                    <Link href={openPanelHref(path, sp, "move")} scroll={false} className={buttonClass("ghost", "md", "w-full border border-rc-dark-border !text-rc-dark-text hover:!bg-rc-dark")}>Move</Link>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-[10px] border border-rc-dark-border px-3 py-2"><div className="rc-label !text-rc-dark-muted">SMS</div><div className={`mt-0.5 text-[13px] ${smsText?.startsWith("Queued") ? "text-[#F0C46C]" : ""}`}>{smsText ?? "None"}</div></div>
              <div className="rounded-[10px] border border-rc-dark-border px-3 py-2"><div className="rc-label !text-rc-dark-muted">Objection</div><div className="mt-0.5 text-[13px]">{val("objection") ?? "None"}</div></div>
              {extras.map(([label, k]) => <div key={k} className="col-span-2 rounded-[10px] border border-rc-dark-border px-3 py-2"><div className="rc-label !text-rc-dark-muted">{label}</div><div className="mt-0.5 text-[13px]">{val(k)}</div></div>)}
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="rc-label !text-rc-dark-muted">QA checks{qa ? ` · ${qaPassed} of 4 pass` : ""}</span>
              {!qa ? <span className="text-[13px] text-rc-dark-muted">Not checked (Reconnect did not talk with anyone).</span> : (
                <div className="flex flex-wrap gap-1.5">{qaKeys.map((k) => {
                  const r = qa[k]; const pass = r?.pass;
                  return <span key={k} title={r?.evidence} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${!r ? "bg-rc-dark-2 text-rc-dark-muted" : pass ? "bg-[#1E3A2A] text-[#9EDBB5]" : "bg-[#4A1F1C] text-[#F2A7A2]"}`}>{!r ? "–" : pass ? "✓" : "✕"} {QA_LABELS[k]}</span>;
                })}</div>
              )}
            </div>
            {events.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="rc-label !text-rc-dark-muted">Events</span>
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                  {events.map((e) => <li key={e.key} className="flex items-center gap-2"><span className="size-1.5 rounded-full" style={{ background: e.dot }} aria-hidden="true" /><span className="flex-1">{e.label}</span><span className="rc-num text-xs text-rc-dark-muted">{e.at}</span></li>)}
                </ul>
              </div>
            )}
          </section>

          {/* Drawer rows */}
          <nav aria-label="More about this call" className="overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
            <Link href={openPanelHref(path, sp, "home")} scroll={false} className="flex items-center gap-3 border-b border-rc-border px-4 py-3 text-rc-text no-underline hover:bg-rc-row-hover hover:no-underline">
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Homeowner &amp; property</span><span className="rc-num block truncate text-xs text-rc-muted">{c.lead.city} · {moneyShort(c.lead.avm)} · {pct(c.lead.ltv) ?? "—"} LTV · {c.lead.firstRate != null ? `${c.lead.firstRate}%` : "—"}</span></span>
              <ChevronRight className="size-4 text-rc-muted" aria-hidden="true" />
            </Link>
            <Link href={openPanelHref(path, sp, "meta")} scroll={false} className="flex items-center gap-3 px-4 py-3 text-rc-text no-underline hover:bg-rc-row-hover hover:no-underline">
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Call info</span><span className="rc-num block truncate text-xs text-rc-muted">{mmss(len)} · Script {c.variant}{c.meta.agentVersion ? ` · agent ${c.meta.agentVersion.split(" ").pop()}` : ""}</span></span>
              <ChevronRight className="size-4 text-rc-muted" aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </div>

      <UrlDrawer panel="home" eyebrow="Homeowner" title={c.lead.name} footer={<Link href={`/leads/${c.lead.id}`} className={buttonClass("primary", "md")}>Open lead</Link>}>
        <div className="flex flex-col gap-4">
          <p className="m-0 text-[13px] text-rc-muted">{c.lead.address}, {c.lead.city} {c.lead.zip}</p>
          <KeyValues items={[["AVM", moneyShort(c.lead.avm)], ["Equity", moneyShort(c.lead.equity)], ["LTV", pct(c.lead.ltv)], ["1st rate", c.lead.firstRate != null ? `${c.lead.firstRate}%` : null], ["Lender", c.lead.lender], ["Dialed number", <span key="d" className="rc-num">{c.dialed}</span>]]} />
        </div>
      </UrlDrawer>
      <UrlDrawer panel="meta" eyebrow={c.meta.startedAt ? stampPT(c.meta.startedAt) : undefined} title="Call info">
        <div className="flex flex-col gap-4">
          <PanelSection label="Call">
            <KeyValues items={[
              ["Started", c.meta.startedAt ? stampPT(c.meta.startedAt) : null], ["Answered", c.meta.answeredAt ? stampPT(c.meta.answeredAt) : null], ["Ended", c.meta.endedAt ? stampPT(c.meta.endedAt) : null], ["Length", <span key="l" className="rc-num">{mmss(len)}</span>],
              ["Source", `${SOURCE[c.source] ?? human(c.source)}${c.campaign ? ` · ${c.campaign}` : ""}`], ["Mode", c.mode === "test" ? "Test" : "Live"],
              ["Agent", <span key="a" className="rc-num">{[c.variant, c.meta.agentVersion?.split(" ").pop(), c.meta.promptHash ? `${c.meta.promptHash.slice(0, 4)}…${c.meta.promptHash.slice(-3)}` : null].filter(Boolean).join(" · ")}</span>],
              ["Outcome from", human(c.meta.outcomeSource)], ["Ended by", c.meta.endedBy ? ENDED_BY[c.meta.endedBy] ?? human(c.meta.endedBy) : null],
            ]} />
          </PanelSection>
          <PanelSection label="QA checks"><QaList checks={qa as Parameters<typeof QaList>[0]["checks"]} /></PanelSection>
          {c.texts.length > 0 && (
            <PanelSection label="Texts">
              <ul className="m-0 flex list-none flex-col gap-2 p-0">{c.texts.map((t) => <li key={t.id} className="rounded-[10px] border border-rc-border-soft px-3 py-2 text-[13px]"><div className="flex justify-between gap-2 text-xs text-rc-muted"><span>{t.direction === "out" ? "To" : "From"} <span className="rc-num">{t.to}</span></span><span>{human(t.status)}</span></div><p className="mb-0 mt-1">{t.body}</p></li>)}</ul>
            </PanelSection>
          )}
          <p className="rc-num m-0 text-[11px] text-rc-faint">Call id {c.id}</p>
        </div>
      </UrlDrawer>
      {booking && canBook && (
        <UrlDrawer panel="move" eyebrow="Move booking" title={c.homeowner}>
          <ActForm action={bookingOpAction} fields={{ id: booking.id, op: "move" }} submit="Move booking">
            <p className="m-0 text-[13px] text-rc-muted">Now: {stampPT(booking.startAt)}. Pick an open slot in the next 2 weeks. Tal&apos;s calendar updates right away.</p>
            {openSlots.length === 0 ? <p className="m-0 text-[13px]">No open slots in the next 2 weeks. <Link href="/calendar" className="underline">Open the calendar</Link></p> : (
              <label className="flex flex-col gap-1.5 text-[13px] font-medium">New time (PT)
                <select name="newStart" required className="h-10 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 text-sm">
                  <option value="">Choose an open slot</option>{openSlots.map((o) => <option key={o.startAt} value={o.startAt}>{o.startAtPT}</option>)}
                </select>
              </label>
            )}
          </ActForm>
        </UrlDrawer>
      )}
    </div>
  );
}
