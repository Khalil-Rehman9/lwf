"use client";
/**
 * Floor (redesign phase 5): headline, status row, 5 stats, homeowner tiles, side panel, two lists and the URL-driven drawers.
 * Polls /api/floor every 3 s while the tab is visible. Every block keeps a fixed size so updates never move the layout.
 */
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { ChevronRight, Clock, Expand, Headphones, Pause, Phone, PhoneOff, Play, Plus, Power } from "lucide-react";
import type { DoneTile, FloorTile, FloorView, LiveTile } from "@/lib/read-floor";
import { clockPT, dayLabelPT, mmss, plural } from "@/lib/format-pt";
import { whenShortPT } from "@/lib/next-step";
import { headline, ordinal, untilText } from "@/lib/floor-format";
import { openPanelHref, readPanel } from "@/lib/panel-url";
import { ButtonLink, Dot, InfoBox, KeyValues, Meter, OutcomeBadge, PanelSection, Pill, buttonClass, isOutcome } from "@/components/rc";
import { UrlDrawer } from "@/components/rc/drawer";
import { ActButton, ActForm } from "@/components/rc/action";
import { PlaybackProvider } from "@/components/rc/playback";
import { WaveformPlayer } from "@/components/rc/player";
import { BrowserCall } from "@/components/browser-call";
import { callMeAction, dialerPauseAction, endCallAction, scheduleCallbackAction, skipQueuedAction } from "@/app/actions/floor";
import { killSwitchAction } from "@/app/actions/settings";
import { callNowAction } from "@/app/actions/leads";
import { bookingOpAction } from "@/app/actions/calendar";
import { BookedRow, CallbackRow, DayBars, DotQueue, Empty, HourBars, LiveWave, MoreTile, PanelStepper, Ring, Signal, Tile } from "./floor/parts";

export type FloorPerms = { callNow: boolean; callsManage: boolean; campaignManage: boolean; leadsManage: boolean; bookingManage: boolean; killOn: boolean; killOff: boolean; recordings: boolean; health: boolean };
const fetcher = async (u: string): Promise<FloorView> => {
  const r = await fetch(u, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 401 ? "signed_out" : "failed");
  return r.json();
};
const NOT_YET = "Not available yet: needs a phone provider feature we have not set up.";
const hourPT = (ms: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(ms));

export function FloorLive({ initial, perms }: { initial: FloorView; perms: FloorPerms }) {
  // Poll fast only while a call is live.
  const { data, error, mutate } = useSWR("/api/floor", fetcher, { fallbackData: initial, refreshInterval: (latest) => (latest?.tiles.some((t) => t.kind === "live") ? 3000 : 10_000), revalidateOnFocus: true, keepPreviousData: true, dedupingInterval: 1000 });
  const d = data ?? initial;
  const path = usePathname(); const params = useSearchParams();
  const href = (panel: string, id?: string) => openPanelHref(path, params, panel, id);
  const [nowMs, setNow] = useState(() => Date.parse(initial.generatedAt));
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const drift = Math.max(0, Math.round((nowMs - Date.parse(d.generatedAt)) / 1000));
  const refresh = () => { void mutate(); };

  // Selection: kept across polls by key (a live call keeps its key when it finishes). Default: the live call, else the latest call, else the first queued lead.
  const [selKey, setSel] = useState<string | null>(null);
  const selected: FloorTile | null = useMemo(() => d.tiles.find((t) => t.key === selKey) ?? d.tiles.find((t) => t.kind === "live" && !t.stale) ?? d.tiles.find((t) => t.kind === "done") ?? d.tiles[0] ?? null, [d.tiles, selKey]);

  const lines = d.header.activeLines;
  const opensLabel = d.window.opensAt ? `${dayLabelPT(d.window.opensAt, new Date(nowMs)) === "Today" ? "at " : ""}${whenShortPT(d.window.opensAt, new Date(nowMs))} PT` : null;
  const h1 = headline({ lines, dialer: d.dialer, windowOpen: d.window.open, opensLabel });
  const nextCb = d.kpi.nextCallback?.at ? Date.parse(d.kpi.nextCallback.at) : null;
  const cbProgress = nextCb && d.kpi.nextCallback?.askedAt ? (nowMs - Date.parse(d.kpi.nextCallback.askedAt)) / Math.max(1, nextCb - Date.parse(d.kpi.nextCallback.askedAt)) : 0;
  const { panel, id } = readPanel(params);

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Headline */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-[1_1_420px]">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-rc-muted">
            <span>Floor</span>
            {d.campaigns.length > 0 && <span className="inline-flex h-[22px] items-center rounded-full border border-rc-border bg-rc-subtle px-2 text-xs text-rc-text-2" title={d.campaigns.join(", ")}>{d.campaigns.length === 1 ? d.campaigns[0] : `${d.campaigns.length} campaigns running`}</span>}
          </div>
          <h1 className="m-0 mt-1 text-[26px] font-medium leading-[1.2] tracking-[-0.02em] text-rc-faint min-[700px]:text-[32px]" aria-live="polite">
            <span className="block">{h1.bold && <strong className="font-medium text-rc-text">{h1.bold}</strong>}{h1.rest}</span>
            <span className="block"><strong className="font-medium text-rc-text">{plural(d.header.callsToday, "call")}</strong> today, <strong className="font-medium text-rc-text">{d.header.bookedToday} booked</strong> with Tal.</span>
          </h1>
        </div>
        <div className="flex items-start gap-4">
          <Signal on={lines > 0} />
          {perms.callNow && <ButtonLink href={href("new")} scroll={false} variant="primary" icon={<Plus aria-hidden="true" />} className="h-10 px-4">New call</ButtonLink>}
        </div>
      </div>

      {/* 2. Status row */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-rc-text-2 [&>*+*]:border-l [&>*+*]:border-rc-border [&>*+*]:pl-3">
        <div className="flex items-center gap-2 !border-l-0 !pl-0">
          {d.dialer === "kill_switch" ? <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full bg-rc-ink px-3 text-[13px] font-medium text-white"><Power className="size-3.5" aria-hidden="true" />Kill switch on</span>
            : d.dialer === "off" ? <span title="DIALER_ENABLED is off in the environment, so campaigns are paused" className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-rc-border px-3 font-medium text-rc-text"><Dot color="var(--rc-text-faint)" />Dialer off</span>
              : d.dialer === "paused" ? <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-rc-border px-3 font-medium text-rc-text"><Dot color="var(--rc-warning)" />Dialer paused</span>
                : <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-rc-border px-3 font-medium text-rc-text"><Dot color="var(--rc-success)" pulse />Dialer running</span>}
          {perms.campaignManage && (d.dialer === "running" || d.dialer === "paused") && (
            <ActButton action={dialerPauseAction} fields={{ paused: d.dialer === "running" ? "true" : "false" }} onDone={refresh} icon={d.dialer === "running" ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}>{d.dialer === "running" ? "Pause" : "Resume"}</ActButton>
          )}
          {d.dialer !== "kill_switch" && perms.killOn && <ActButton action={killSwitchAction} fields={{ on: "true" }} onDone={refresh} title="Turn on the kill switch" className="!w-[30px] !px-0 text-rc-danger-text" confirm="Turn the kill switch on? No new calls or texts go out until an admin turns it off." icon={<Power aria-hidden="true" />}><span className="sr-only">Turn on the kill switch</span></ActButton>}
          {d.dialer === "kill_switch" && perms.killOff && <ActButton action={killSwitchAction} fields={{ on: "false" }} onDone={refresh} title="Turn off the kill switch" className="!w-[30px] !px-0" confirm="Turn the kill switch off? Calls and texts can go out again." icon={<Power aria-hidden="true" />}><span className="sr-only">Turn off the kill switch</span></ActButton>}
        </div>
        <span>{d.window.holiday ? "Holiday · no calls today" : d.window.open ? `Calling hours open · till ${fmtHour(d.window.endHour)} PT` : `Calling hours closed · opens ${opensLabel ?? "later"}`}</span>
        <Link href="/campaigns#capacity" title={d.capacity.providerBusy24h ? `The call provider refused ${d.capacity.providerBusy24h} dial(s) as busy in the last 24 hours` : "Lines in use of the system limit"} className="inline-flex items-center gap-1.5 text-rc-text-2 no-underline hover:text-rc-text hover:underline max-md:min-h-11">{d.capacity.providerBusy24h > 0 && <Dot color="var(--rc-warning)" />}<span><span className="rc-num">{lines}</span> of <span className="rc-num">{d.capacity.maxLines}</span> lines</span></Link>
        <span className="inline-flex items-center gap-2"><span><span className="rc-num">{d.minutes.used.toLocaleString("en-US")}</span> of <span className="rc-num">{d.minutes.cap.toLocaleString("en-US")}</span> minutes this month</span><Meter value={d.minutes.cap ? d.minutes.used / d.minutes.cap : 0} className="w-16" color={d.minutes.cap && d.minutes.used / d.minutes.cap >= 0.9 ? "var(--rc-danger)" : "var(--rc-ink)"} label="Minutes used this month" /></span>
        {d.sms.enabled ? <span>SMS on</span> : <Link href="/settings#set-safety" className="text-rc-warning-text no-underline hover:text-rc-warning-strong hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">SMS off · {d.sms.queued} queued</Link>}
        <Link href={href("system")} scroll={false} className="inline-flex items-center gap-1.5 text-rc-text-2 no-underline hover:text-rc-text hover:underline max-md:min-h-11"><Dot color={d.system.ok ? "var(--rc-success)" : "var(--rc-warning)"} />{d.system.ok ? "All systems OK" : `${plural(d.system.issues, "system")} need${d.system.issues === 1 ? "s" : ""} a look`}</Link>
        <span className="ml-auto !border-l-0 text-xs text-rc-muted" aria-live="polite">{error ? "Reconnecting…" : drift > 6 ? `Updated ${drift}s ago` : "Live"}</span>
      </div>
      {error && <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-2.5 text-sm text-rc-danger-strong">{error.message === "signed_out" ? <>Your session expired. <Link className="underline" href="/login">Sign in again</Link>.</> : "Could not refresh the floor. Showing the last data."}</div>}

      {/* 3–5. Stats + tiles, side panel */}
      <div className="flex flex-col items-stretch gap-4 min-[1000px]:flex-row min-[1000px]:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <section aria-label="Today" className="grid grid-cols-2 gap-y-3 min-[560px]:grid-cols-3 min-[1180px]:grid-cols-5 [&>*]:px-1 min-[1180px]:[&>*+*]:border-l min-[1180px]:[&>*+*]:border-rc-border min-[1180px]:[&>*+*]:pl-4">
            <Stat value={d.kpi.talking} label="Talking" tone={d.kpi.talking ? "success" : undefined} chart={<LiveWave on={d.kpi.talking > 0} />} />
            <Stat value={d.kpi.done} label="Done · by hour" chart={<HourBars hours={d.kpi.byHour} nowHour={hourPT(nowMs)} />} />
            <Stat value={d.kpi.callbacks} label={nextCb ? `Call back · ${nextCb > nowMs ? `in ${untilText(nextCb - nowMs)}` : "due"}` : "Call back"} chart={d.kpi.callbacks ? <Ring progress={cbProgress} label="Time to the next call back" /> : null} />
            <Stat value={d.kpi.booked7} label="Booked · 7 days" chart={<DayBars days={d.kpi.booked7Days} />} />
            <Stat value={d.kpi.upNext} label="Up next" chart={<DotQueue n={d.kpi.upNext} />} href="/queue" />
          </section>

          {d.tiles.length === 0 ? (
            <Empty>{d.dialer !== "running" ? "Nothing is being dialed and nobody was called today." : "Nobody was called today and nobody is waiting in a running campaign."} <Link href="/campaigns" className="font-medium">Open campaigns</Link></Empty>
          ) : (
            <ul aria-label="Today's homeowners" className="m-0 grid list-none gap-2 p-0 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]">
              {d.tiles.map((t) => <Tile key={t.key} t={t} selected={selected?.key === t.key} onSelect={() => setSel(t.key)} drift={drift} />)}
              {d.moreInQueue > 0 && <MoreTile n={d.moreInQueue} />}
            </ul>
          )}
        </div>
        <aside aria-label="Selected homeowner" className="flex w-full shrink-0 flex-col gap-3.5 rounded-rc-panel border border-rc-border bg-rc-surface p-4 min-[1000px]:sticky min-[1000px]:top-3 min-[1000px]:w-[clamp(300px,26vw,340px)]">
          {selected ? <SidePanelBody key={selected.key} t={selected} d={d} perms={perms} drift={drift} href={href} refresh={refresh} /> : <p className="m-0 text-[13px] text-rc-muted">Pick a homeowner to see their call.</p>}
        </aside>
      </div>

      {/* 6. Lists */}
      <div className="grid gap-4 min-[900px]:grid-cols-2">
        <ListCard title="Booked with Tal" count={d.booked.length} sub="this week" link={<Link href="/calendar">Calendar</Link>}>
          {d.booked.length === 0 ? <p className="m-0 px-4 py-5 text-[13px] text-rc-muted">No calls with Tal this week yet.</p> : <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">{d.booked.map((b) => <BookedRow key={b.id} b={b} href={href("booked", b.id)} nowMs={nowMs} />)}</ul>}
        </ListCard>
        <ListCard title="Asked for a call back" count={d.callbackList.length} link={<Link href="/leads?status=callback">Call backs</Link>}>
          {d.callbackList.length === 0 ? <p className="m-0 px-4 py-5 text-[13px] text-rc-muted">Nobody is waiting for a call back.</p> : <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">{d.callbackList.map((c) => <CallbackRow key={c.leadId} c={c} href={href("callback", c.leadId)} nowMs={nowMs} />)}</ul>}
        </ListCard>
      </div>

      {/* 7. Drawers (URL-driven) */}
      <Drawers d={d} perms={perms} panel={panel} id={id} drift={drift} nowMs={nowMs} refresh={refresh} />
    </div>
  );
}

const fmtHour = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? "AM" : "PM"}`;

function Stat({ value, label, chart, tone, href }: { value: number; label: string; chart?: ReactNode; tone?: "success"; href?: string }) {
  const body = (
    <>
      <span className="flex h-[34px] items-center gap-2.5"><span key={value} className={`rc-num animate-[rc-drop_400ms_var(--rc-ease-enter)_both] text-[26px] font-medium leading-none ${tone === "success" ? "text-rc-success-text" : "text-rc-text"}`}>{value.toLocaleString("en-US")}</span>{chart}</span>
      <span className="block truncate text-xs text-rc-muted">{label}</span>
    </>
  );
  return href ? <Link href={href} className="block min-w-0 text-rc-text no-underline hover:text-rc-text hover:no-underline">{body}</Link> : <div className="min-w-0">{body}</div>;
}

function ListCard({ title, count, sub, link, children }: { title: string; count: number; sub?: string; link: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
      <header className="flex items-center gap-2 border-b border-rc-border px-4 py-3">
        <h2 className="m-0 text-base font-semibold">{title}</h2>
        <span className="rc-num text-[13px] text-rc-success-text">{count}</span>{sub && <span className="font-mono text-xs text-rc-muted">{sub}</span>}
        <span className="ml-auto text-[13px] [&_a]:text-rc-link [&_a]:underline">{link}</span>
      </header>
      {children}
    </section>
  );
}

/** Disabled control with a hover/focus tooltip (Listen in, Hand to Tal: need a provider spike). */
function NotYet({ icon, label, className = "" }: { icon: ReactNode; label: string; className?: string }) {
  return (
    <span tabIndex={0} title={NOT_YET} aria-label={`${label}. ${NOT_YET}`} className={`group relative block rounded-rc-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink ${className}`}>
      <button type="button" disabled aria-hidden="true" tabIndex={-1} className={buttonClass("secondary", "md", "w-full")}>{icon}{label}</button>
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 hidden w-[200px] -translate-x-1/2 rounded-[8px] bg-rc-ink px-2.5 py-1.5 text-center text-xs text-white group-hover:block group-focus-visible:block">Not available yet</span>
    </span>
  );
}

function SidePanelBody({ t, d, perms, drift, href, refresh }: { t: FloorTile; d: FloorView; perms: FloorPerms; drift: number; href: (p: string, id?: string) => string; refresh: () => void }) {
  if (t.kind === "live") {
    const talking = t.status === "in_progress" && !t.stale;
    return (
      <>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1"><div className="text-[17px] font-semibold leading-tight">{t.name}</div><div className="mt-0.5 text-xs text-rc-muted">{t.city}{t.line ? ` · Line ${t.line}` : ""} · Script {t.variant}</div></div>
          <span className="rc-num text-xl leading-none" aria-label={`Talking for ${mmss(t.elapsedSec + drift)}`}>{talking ? mmss(t.elapsedSec + drift) : "--:--"}</span>
        </div>
        <div className="flex h-11 items-center justify-center rounded-[10px] bg-rc-subtle">{t.stale ? <Pill tone="warning" dashed>Stale · waiting for the reconciler</Pill> : talking ? <LiveWave on bars={22} /> : <span className="text-[13px] text-rc-text-2">{t.status === "ringing" ? "Ringing…" : "Dialing…"}</span>}</div>
        <PanelStepper step={t.step} live={talking} />
        <InfoBox>The transcript arrives when the call ends. Until then Reconnect shows the step and the timer.</InfoBox>
        <div className="grid grid-cols-2 gap-2">
          <NotYet icon={<Headphones aria-hidden="true" />} label="Listen in" />
          <NotYet icon={<Expand aria-hidden="true" />} label="Hand to Tal" />
        </div>
        {t.ending ? <p className="m-0 text-center text-[13px] text-rc-danger-text">Hanging up. The call leaves the Floor when the phone line confirms.</p> : perms.callsManage && <EndButton callId={t.callId} refresh={refresh} />}
        <ButtonLink href={href("live", t.callId)} scroll={false} variant="primary" className="h-10 w-full" iconRight={<ChevronRight aria-hidden="true" />}>Open call</ButtonLink>
      </>
    );
  }
  if (t.kind === "done") {
    return (
      <>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1"><div className="text-[17px] font-semibold leading-tight">{t.name}</div><div className="mt-0.5 text-xs text-rc-muted">{t.city} · Script {t.variant} · <span className="rc-num">{mmss(t.lengthSec ?? 0)}</span></div></div>
          <span className="rc-num text-xs text-rc-muted">{clockPT(t.at)}</span>
        </div>
        <span className="self-start">{isOutcome(t.outcome) ? <OutcomeBadge outcome={t.outcome} /> : <OutcomeBadge status="ended" />}</span>
        {(t.lengthSec ?? 0) > 0 && (
          <PlaybackProvider key={t.callId} src={t.hasRecording && perms.recordings ? `/api/calls/${t.callId}/recording` : null} durationSec={t.lengthSec}>
            <WaveformPlayer seed={t.callId} bars={40} size="sm" />
          </PlaybackProvider>
        )}
        {t.step < 0 ? <p className="m-0 text-[13px] text-rc-muted">Nobody picked up.</p> : <PanelStepper step={t.step} />}
        {t.summary && <InfoBox>{t.summary}</InfoBox>}
        <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--rc-border)]"><span className="rc-label">Next step</span><span className="text-sm font-medium">{t.next}</span></div>
        <ButtonLink href={`/calls/${t.callId}`} variant="primary" className="h-10 w-full" iconRight={<ChevronRight aria-hidden="true" />}>Open full call</ButtonLink>
      </>
    );
  }
  const paused = d.queue.paused;
  return (
    <>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1"><div className="text-[17px] font-semibold leading-tight">{t.name}</div><div className="mt-0.5 text-xs text-rc-muted">{t.city} · {t.tryNo > 1 ? `call ${ordinal(t.tryNo)}` : "not called yet"}</div></div>
        <span className="rc-num text-xs text-rc-muted">{t.etaAt ? `~${clockPT(t.etaAt).replace(/ [AP]M$/, "")}` : ""}</span>
      </div>
      <span className="self-start"><Pill tone="neutral" icon={<Clock aria-hidden="true" />}>{t.etaAt ? <>Up next · <span className="rc-num">~{clockPT(t.etaAt)}</span></> : `#${t.position} · ${paused === "kill_switch" ? "kill switch on" : "dialer paused"}`}</Pill></span>
      <KeyValues items={[["Area", `${t.city} ${t.zip}`], ["Try", `${ordinal(t.tryNo)} try${t.callback ? " · call back" : ""}`], ["Campaign", t.campaign], ["Script", t.variant]]} />
      <PanelStepper step={-1} />
      <InfoBox>{paused ? "Nothing is being dialed right now, so this homeowner waits in line." : `Reconnect calls when a line frees up and calling hours allow. Estimate: ${plural(d.queue.maxConcurrent, "line")}, ${mmss(d.queue.avgCallSec)} average call.`}</InfoBox>
      <div className="grid grid-cols-2 gap-2">
        {perms.callNow ? <ActButton action={callNowAction} fields={{ leadId: t.leadId, variant: t.variant }} onDone={refresh} size="md" className="w-full" icon={<Phone aria-hidden="true" />} confirm={`Call ${t.name} now?`}>Call now</ActButton> : <span />}
        {perms.campaignManage && <ActButton action={skipQueuedAction} fields={{ campaignId: t.campaignId, leadId: t.leadId }} onDone={refresh} size="md" className="w-full" confirm={`Skip ${t.name} in ${t.campaign}?`}>Skip</ActButton>}
      </div>
      <ButtonLink href={`/leads/${t.leadId}`} variant="primary" className="h-10 w-full" iconRight={<ChevronRight aria-hidden="true" />}>Open lead</ButtonLink>
    </>
  );
}

const EndButton = ({ callId, refresh }: { callId: string; refresh: () => void }) => (
  <ActButton action={endCallAction} fields={{ callId }} onDone={refresh} variant="danger" size="md" className="w-full" icon={<PhoneOff aria-hidden="true" />} confirm="End this call now? Reconnect hangs up right away.">End</ActButton>
);

function Drawers({ d, perms, panel, id, drift, nowMs, refresh }: { d: FloorView; perms: FloorPerms; panel: string | null; id: string | null; drift: number; nowMs: number; refresh: () => void }) {
  const now = new Date(nowMs);
  const live = panel === "live" ? d.tiles.find((t): t is LiveTile | DoneTile => t.kind !== "queued" && t.callId === id) : undefined;
  const cb = panel === "callback" ? d.callbackList.find((c) => c.leadId === id) : undefined;
  const bk = panel === "booked" ? d.booked.find((b) => b.id === id) : undefined;
  const [slot, setSlot] = useState<string | null>(null);
  return (
    <>
      <UrlDrawer panel="live" title={live?.name ?? "Call"} footer={live?.kind === "live" ? (
        <div className="grid w-full grid-cols-2 gap-2">
          <NotYet icon={<Headphones aria-hidden="true" />} label="Listen in" />
          <NotYet icon={<Expand aria-hidden="true" />} label="Hand to Tal" />
          {perms.callsManage && !live.ending && <div className="col-span-2 flex flex-col"><EndButton callId={live.callId} refresh={refresh} /></div>}
        </div>
      ) : live ? <ButtonLink href={`/calls/${live.callId}`} variant="primary" className="w-full">Open full call</ButtonLink> : undefined}>
        {!live ? <p className="text-[13px] text-rc-muted">This call is no longer on the Floor. <Link href="/calls">Open Calls</Link></p> : live.kind === "live" ? (
          <div className="flex flex-col gap-4">
            <p className="m-0 text-[13px] text-rc-muted">{live.stale ? "Stale" : live.status === "in_progress" ? <>Talking · <span className="rc-num">{mmss(live.elapsedSec + drift)}</span></> : live.status === "ringing" ? "Ringing" : "Dialing"} · {live.city}</p>
            <KeyValues items={[["Line", <span key="l" className="rc-num">{live.line ? `Line ${live.line} · ` : ""}{live.dialed}</span>], ["Started", clockPT(live.startedAt)], ["Script", `Script ${live.variant}`], ["Step", live.step >= 0 ? `${live.step + 1} of 5` : "Not connected"], ["Campaign", live.campaign ?? "Call now"]]} />
            <PanelSection label="How far Reconnect got"><PanelStepper step={live.step} live={live.status === "in_progress" && !live.stale} /></PanelSection>
            <PanelSection label="Transcript"><InfoBox>The transcript is not live yet: it arrives from the voice agent when the call ends, then shows on the call page.</InfoBox></PanelSection>
          </div>
        ) : (
          <div className="flex flex-col gap-3"><p className="m-0 text-[13px] text-rc-muted">This call just ended.</p>{isOutcome(live.outcome) && <span className="self-start"><OutcomeBadge outcome={live.outcome} /></span>}{live.summary && <InfoBox>{live.summary}</InfoBox>}</div>
        )}
      </UrlDrawer>

      <UrlDrawer panel="new" title="New call" footer={undefined}>
        <p className="-mt-1 mb-4 text-[13px] text-rc-muted">Reconnect calls one number now: yours, to test a script.</p>
        {perms.callNow ? (
          <ActForm action={callMeAction} submit="Call now" onDone={(ok) => { if (ok) refresh(); }} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Homeowner name<input name="name" required maxLength={80} placeholder="Your name" className="h-10 w-full rounded-rc-control border border-rc-border px-3 text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink" /></label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Phone<input name="number" required inputMode="tel" autoComplete="off" placeholder="(555) 555-0100" className="h-10 w-full rounded-rc-control border border-rc-border px-3 font-mono text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink" /></label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Script<select name="variant" className="h-10 w-full rounded-rc-control border border-rc-border bg-rc-surface px-2.5 text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink"><option value="A">Variant A · ask to text</option><option value="B">Variant B · ask to book</option></select></label>
            <InfoBox>Reconnect dials only the number you type. The kill switch, TEST mode and Do not call still apply. The call shows on the Floor once it rings.</InfoBox>
          </ActForm>
        ) : <p className="text-[13px] text-rc-muted">Your role cannot place calls.</p>}
        {perms.callNow && <div className="mt-5"><PanelSection label="Or talk in your browser"><BrowserCall onDone={refresh} /></PanelSection></div>}
      </UrlDrawer>

      <UrlDrawer panel="callback" title={cb?.name ?? "Call back"}>
        {!cb ? <p className="text-[13px] text-rc-muted">This call back is no longer waiting.</p> : (
          <div className="flex flex-col gap-4">
            <p className="m-0 -mt-1 text-[13px] text-rc-muted">Asked to be called back · {cb.city}</p>
            <KeyValues items={[
              ["Last call", cb.askedAt ? <span key="a" className="rc-num">{dayLabelPT(cb.askedAt, now)} {clockPT(cb.askedAt)} · {mmss(cb.lastLengthSec ?? 0)}</span> : "—"],
              ["Asked for", cb.nextCallAt ? `${dayLabelPT(cb.nextCallAt, now)} ${clockPT(cb.nextCallAt)}` : "No time given"],
              ["Phone", <span key="p" className="rc-num">{cb.phone}</span>], ["Attempt", `${ordinal(cb.tryNo)} call`],
            ]} />
            {(cb.said || cb.note) && <PanelSection label="What they said"><InfoBox>{cb.said ? `“${cb.said}”` : cb.note}</InfoBox></PanelSection>}
            {perms.leadsManage && cb.slots.length > 0 && (
              <PanelSection label="Reconnect calls back at">
                <ActForm action={scheduleCallbackAction} fields={{ leadId: cb.leadId, at: slot ?? cb.slots[0] }} submit="Schedule callback" onDone={(ok) => { if (ok) refresh(); }}>
                  <div role="radiogroup" aria-label="Callback time" className="flex flex-wrap gap-1.5">
                    {cb.slots.map((s) => { const on = (slot ?? cb.slots[0]) === s; return <button key={s} type="button" role="radio" aria-checked={on} onClick={() => setSlot(s)} className={`h-[30px] rounded-full border px-3 font-mono text-[13px] ${on ? "border-rc-ink bg-rc-ink text-white" : "border-rc-border bg-rc-surface hover:bg-rc-canvas"}`}>{dayLabelPT(s, now) === "Today" ? "" : `${whenShortPT(s, now).split(" ")[0]} `}{clockPT(s)}</button>; })}
                  </div>
                </ActForm>
              </PanelSection>
            )}
            <ButtonLink href={`/leads/${cb.leadId}`}>Open lead</ButtonLink>
          </div>
        )}
      </UrlDrawer>

      <UrlDrawer panel="booked" title={bk?.name ?? "Booking"}>
        {!bk ? <p className="text-[13px] text-rc-muted">This booking is not on this week&apos;s list any more. <Link href="/calendar">Open calendar</Link></p> : (
          <div className="flex flex-col gap-4">
            <span className="self-start">{bk.status === "confirmed" ? <Pill tone="success">Confirmed</Pill> : bk.status === "done" ? <Pill tone="neutral">Done</Pill> : <Pill tone="warning" dashed>Not confirmed</Pill>}</span>
            <KeyValues items={[["When", `${dayLabelPT(bk.startAt, now)} ${clockPT(bk.startAt)} PT · 10 min`], ["Booked by", `Reconnect${bk.variant ? ` · Script ${bk.variant}` : ""} · ${dayLabelPT(bk.createdAt, now)} ${clockPT(bk.createdAt)}`], ["Area", bk.city ?? "—"]]} />
            {bk.summary && <PanelSection label="From the call"><InfoBox>{bk.summary}</InfoBox></PanelSection>}
            <div className="flex flex-wrap gap-2">
              {perms.bookingManage && (bk.status === "booked" || bk.status === "moved") && <ActButton action={bookingOpAction} fields={{ id: bk.id, op: "confirm" }} onDone={refresh} variant="primary" size="md">Confirm with Tal</ActButton>}
              <ButtonLink href="/calendar">Open calendar</ButtonLink>
              {bk.callId && <ButtonLink href={`/calls/${bk.callId}`}>Open call</ButtonLink>}
            </div>
          </div>
        )}
      </UrlDrawer>

      <UrlDrawer panel="system" title="System" footer={perms.health ? <ButtonLink href="/health" className="w-full">Open Health</ButtonLink> : undefined}>
        <p className="-mt-1 mb-3 text-[13px] text-rc-muted">{d.system.ok ? "All OK" : `${plural(d.system.issues, "system")} to check`} · checked {Math.max(0, Math.round((nowMs - Date.parse(d.system.checkedAt)) / 1000))}s ago</p>
        <ul className="m-0 flex list-none flex-col divide-y divide-rc-border-soft rounded-[10px] border border-rc-border-soft p-0">
          {d.system.items.map((it) => (
            <li key={it.key} className="flex items-center gap-3 px-3 py-2.5">
              <Dot color={it.state === "ok" ? "var(--rc-success)" : it.state === "warn" ? "var(--rc-warning)" : "var(--rc-text-faint)"} />
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{it.label}</span><span className="block text-xs text-rc-muted">{it.note}</span></span>
              <Pill tone={it.state === "ok" ? "success" : it.state === "warn" ? "warning" : "neutral"}>{it.state === "ok" ? "OK" : it.state === "warn" ? "Check" : "Off"}</Pill>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-rc-muted">Reconnect does not measure response times. Each line shows when it last heard from that system.</p>
      </UrlDrawer>
    </>
  );
}
