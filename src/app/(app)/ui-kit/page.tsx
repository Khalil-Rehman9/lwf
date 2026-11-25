import { redirect } from "next/navigation";
import { CalendarPlus, Download, PhoneCall, Search } from "lucide-react";
import { getSession } from "@/lib/auth";
import { maskPhone } from "@/lib/mask";
import type { StepTime } from "@/lib/steps";
import { moneyShort, mmss } from "@/lib/format-pt";
import { openPanelHref, readPanel, withParam, closePanelHref } from "@/lib/panel-url";
import {
  Button, ButtonLink, Chip, CountBadge, DataTable, Donut, EligibilityBadge, InfoBox, KeyValues, KpiRow, KpiStat, OutcomeBadge, OUTCOME_META, OUTCOME_ORDER,
  PanelSection, QaDots, QaList, RowLink, ScriptStepper, ScriptTag, Section, SidePanel, Sparkline, Stack, StackBar, StepList, TablePager, Tag, Td, Th, Tr,
  WeekBars, BarRow, WithSidePanel, Segmented, segmentClass, ELIGIBILITY_META, type EligibilityKey, type OutcomeKey, type QaDot,
} from "@/components/rc";
import { UrlDrawer } from "@/components/rc/drawer";
import { PlaybackProvider } from "@/components/rc/playback";
import { WaveformPlayer } from "@/components/rc/player";
import { Transcript } from "@/components/rc/transcript";

export const dynamic = "force-dynamic";

/** Internal page: every shared component with made-up data (no real homeowners). Not in the sidebar; open /ui-kit. */
type Row = { id: string; when: string; day: string; name: string; city: string; phone: string; variant: "A" | "B"; len: number; outcome: OutcomeKey; qa: string; step: number; next: string; callNow?: boolean };
const ROWS: Row[] = [
  { id: "c1", when: "1:24 PM", day: "Today", name: "Jordan & Priya Ellis", city: "Calabasas", phone: "+18185550136", variant: "A", len: 124, outcome: "text_sent", qa: "pppp", step: 3, next: "Text queued" },
  { id: "c2", when: "1:08 PM", day: "Today", name: "Morgan Hale", city: "Hidden Hills", phone: "+18185550117", variant: "B", len: 0, outcome: "failed", qa: "", step: -1, next: "Retry at 3:00 PM" },
  { id: "c3", when: "12:52 PM", day: "Today", name: "Sam & Lee Okafor", city: "Calabasas", phone: "+18185550161", variant: "B", len: 192, outcome: "callback", qa: "pppp", step: 1, next: "Call after 4 PM", callNow: true },
  { id: "c4", when: "11:40 AM", day: "Today", name: "Casey & Robin Tran", city: "West Hills", phone: "+18185550180", variant: "A", len: 106, outcome: "booked", qa: "pppp", step: 4, next: "Tal · Wed 3 PM" },
  { id: "c5", when: "10:12 AM", day: "Today", name: "Avery Brooks", city: "Woodland Hills", phone: "+18185550112", variant: "B", len: 41, outcome: "voicemail", qa: "", step: -1, next: "Try again Thu" },
  { id: "c6", when: "4:41 PM", day: "Nov 23", name: "Taylor & Jamie Reyes", city: "Calabasas", phone: "+18185550128", variant: "A", len: 108, outcome: "declined", qa: "fppp", step: 0, next: "None" },
  { id: "c7", when: "5:20 PM", day: "Nov 22", name: "Riley Chen", city: "Agoura Hills", phone: "+18185550134", variant: "A", len: 62, outcome: "removed", qa: "pppp", step: 0, next: "On Do not call" },
];
const COUNTS: Record<OutcomeKey, number> = { booked: 4, text_sent: 4, callback: 3, voicemail: 7, no_answer: 6, busy: 2, declined: 5, wrong_number: 1, removed: 2, failed: 3, timed_out: 1 };
const DAYS = [["W", 5, 1], ["T", 7, 1], ["F", 4, 0], ["S", 0, 0], ["S", 0, 0], ["M", 9, 1], ["T", 7, 1]] as const;
const dots = (q: string): QaDot[] => (q ? [...q].map((c) => (c === "p" ? "pass" : "fail")) : ["none", "none", "none", "none"]);
const checks = (q: string) => (q ? Object.fromEntries((["max_two_pushes", "no_rates_quoted", "identified_as_ai", "banned_words_absent"] as const).map((k, i) => [k, { pass: q[i] === "p", evidence: "demo" }])) : null);
const MARKERS: StepTime[] = [
  { key: "opener", label: "Opener", atSec: 0, estimated: false }, { key: "permission", label: "Permission", atSec: 35, estimated: true },
  { key: "number", label: "Number", atSec: 55, estimated: false }, { key: "text", label: "Text sent", atSec: 73, estimated: false }, { key: "booked", label: "Booked", atSec: 89, estimated: false },
];
const TURNS = [
  { role: "agent", message: "Hi Casey, this is Reconnect, an AI assistant for Tal at Light Work Finance. This call may be recorded. Do you have a quick minute?", timeInCallSecs: 0 },
  { role: "user", message: "Sure, what's up?", timeInCallSecs: 9 },
  { role: "agent", message: "Tal works with homeowners in West Hills, and your place came up as one with good equity. Would it be alright if I text you a two-line summary?", timeInCallSecs: 14 },
  { role: "user", message: "Yes, that's fine.", timeInCallSecs: 35 },
  { role: "agent", message: "Perfect. What's the best mobile number for that?", timeInCallSecs: 39 },
  { role: "user", message: `It's ${maskPhone("+13055559080")}.`, timeInCallSecs: 47 },
  { role: "agent", message: "Got it. Does a ten-minute call with Tal make sense? I have Wednesday at two or three.", timeInCallSecs: 76 },
  { role: "user", message: "Three works.", timeInCallSecs: 86 },
  { role: "agent", message: "You're booked for Wednesday at 3 PM Pacific. Thanks, Casey!", timeInCallSecs: 92 },
];
const TOOLS = [
  { id: "t1", name: "capture_mobile_number", atSec: 55, detail: maskPhone("+13055559080") },
  { id: "t2", name: "send_sms_summary", atSec: 73, detail: "queued · SMS off", tone: "warning" as const },
  { id: "t3", name: "book_appointment", atSec: 89, detail: "Wed 3:00 PM PT" },
];

export default async function UiKitPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const path = "/ui-kit";
  const tab = typeof sp.outcome === "string" ? sp.outcome : "all";
  const script = typeof sp.script === "string" ? sp.script : "all";
  const { panel, id } = readPanel(sp);
  const rows = ROWS.filter((r) => (tab === "all" || r.outcome === tab) && (script === "all" || r.variant === script));
  const cur = ROWS.find((r) => r.id === (panel === "call" ? id : null)) ?? ROWS[3];
  const total = Object.values(COUNTS).reduce((a, b) => a + b, 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="m-0 text-[28px] font-semibold tracking-[-0.01em]">UI kit</h1>
        <p className="mt-0.5 text-sm text-rc-muted">Shared components for the redesign (phase 2). Demo data only, names and numbers are made up.</p>
      </div>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<PhoneCall />}>Open call</Button>
          <Button>Listen</Button>
          <Button variant="danger">Add to DNC</Button>
          <Button variant="danger-solid">Switch to live…</Button>
          <Button disabled>Disabled</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="sm" icon={<Download />}>Export CSV</Button>
          <ButtonLink href={openPanelHref(path, sp, "demo")} variant="primary" size="sm" icon={<CalendarPlus />} scroll={false}>Open drawer</ButtonLink>
          <Segmented label="Script">{(["all", "A", "B"] as const).map((k) => <a key={k} href={withParam(path, sp, "script", k === "all" ? null : k)} className={segmentClass(script === k)}>{k === "all" ? "Both scripts" : `Script ${k}`}</a>)}</Segmented>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-col gap-3">
          <div className="rc-label">Call outcome (11) and live states</div>
          <div className="flex flex-wrap gap-2">
            <OutcomeBadge status="ringing" /><OutcomeBadge status="in_progress" /><OutcomeBadge stale />
            {OUTCOME_ORDER.map((o) => <OutcomeBadge key={o} outcome={o} />)}
          </div>
          <div className="rc-label">Eligibility</div>
          <div className="flex flex-wrap gap-2">{(Object.keys(ELIGIBILITY_META) as EligibilityKey[]).map((k) => <EligibilityBadge key={k} kind={k} />)}</div>
          <div className="rc-label">Tags</div>
          <div className="flex flex-wrap items-center gap-2"><ScriptTag variant="A" /><ScriptTag variant="B" /><Tag>Call now</Tag><Tag>Campaign</Tag><Tag tone="warning">1 warning</Tag><CountBadge n={3} /></div>
        </div>
      </Section>

      <div className="flex flex-col gap-2">
        <div className="rc-label">KPI stat</div>
        <KpiRow label="Today">
          <KpiStat label="Calls today" value={7} sub="+3 vs Mon" chart={<Sparkline values={[2, 4, 3, 6, 5, 7]} label="Calls trend" />} />
          <KpiStat label="Booked" value={1} tone="success" sub="1 to confirm" />
          <KpiStat label="Callbacks due" value={3} tone="warning" sub="next 2:30 PM" />
          <KpiStat label="Minutes" value={25} sub="of 3,000 this month" meter={25 / 3000} />
          <KpiStat label="Pipeline equity" value={moneyShort(2_430_000)} sub="booked leads" />
        </KpiRow>
      </div>

      <section aria-label="Last 7 days" className="flex flex-wrap overflow-hidden rounded-rc-card border border-rc-border">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-2.5 px-4 py-3.5">
          <div className="flex items-end gap-2.5">
            <span className="rc-num text-[30px] font-medium leading-none">{total}</span>
            <span className="flex-1 text-[13px] text-rc-muted">calls · last 7 days</span>
            <WeekBars label="Calls per day" days={DAYS.map(([d, n, b], i) => ({ key: String(i), initial: d, total: n, part: b }))} />
          </div>
          <StackBar label="Outcome mix" segments={OUTCOME_ORDER.map((o) => ({ key: o, value: COUNTS[o], color: OUTCOME_META[o].fill, label: OUTCOME_META[o].label }))} />
          <div role="tablist" aria-label="Outcome" className="flex flex-wrap gap-1.5">
            <Chip label="All" count={total} color="var(--rc-ink)" selected={tab === "all"} href={withParam(path, sp, "outcome", null)} />
            {OUTCOME_ORDER.map((o) => <Chip key={o} label={OUTCOME_META[o].short} count={COUNTS[o]} color={OUTCOME_META[o].fill} selected={tab === o} href={withParam(path, sp, "outcome", o)} />)}
          </div>
        </div>
        <div className="flex flex-[1_1_200px] flex-col gap-2 border-l border-rc-border bg-rc-row-hover px-4 py-3.5">
          <div className="rc-label">Booked rate by script</div>
          <BarRow label="A" value={0.63} display="14%" />
          <BarRow label="B" value={0.32} display="7%" color="var(--rc-text-faint)" />
          <span className="text-xs text-rc-muted">A books 2× more · 19 vs 19 calls</span>
        </div>
        <div className="flex flex-[1_1_200px] flex-col gap-2 border-l border-rc-border bg-rc-row-hover px-4 py-3.5">
          <div className="rc-label">QA checks</div>
          <div className="flex items-center gap-3">
            <Donut value={21} total={23} label="21 of 23 pass" />
            <span className="flex flex-col"><span><span className="rc-num text-[22px] font-medium text-rc-danger-text">2</span> <span className="text-[13px] text-rc-muted">failed a check</span></span><span className="text-xs text-rc-muted">21 of 23 talks pass all 4</span></span>
          </div>
        </div>
      </section>

      <WithSidePanel>
        <DataTable label="Calls" className="w-full flex-1" footer={<TablePager page={1} pageSize={25} total={rows.length} hrefFor={(p) => withParam(path, sp, "page", String(p))} />}>
          <thead><tr><Th>When</Th><Th>Homeowner</Th><Th>Outcome</Th><Th>Length</Th><Th align="center">Script</Th><Th>QA</Th><Th>Next step</Th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.id} href={openPanelHref(path, sp, "call", r.id)} selected={r.id === cur.id}>
                <Td mono><RowLink href={openPanelHref(path, sp, "call", r.id)}><Stack mono top={r.when} bottom={r.day} /></RowLink></Td>
                <Td><Stack top={r.name} bottom={r.city} />{r.callNow && <Tag>Call now</Tag>}</Td>
                <Td><OutcomeBadge outcome={r.outcome} variant="dot" /></Td>
                <Td mono>{mmss(r.len)}</Td>
                <Td align="center"><ScriptTag variant={r.variant} /></Td>
                <Td><QaDots dots={dots(r.qa)} /></Td>
                <Td className="min-w-[120px] text-[13px] text-rc-text-2">{r.next}</Td>
              </Tr>
            ))}
          </tbody>
        </DataTable>
        <SidePanel label="Selected call" closeHref={panel === "call" ? closePanelHref(path, sp) : undefined}>
          <div className="flex items-start gap-2.5 pr-6">
            <div className="min-w-0 flex-1"><div className="text-[17px] font-semibold leading-tight">{cur.name}</div><div className="mt-0.5 text-xs text-rc-muted">{cur.city} · <span className="rc-num">{maskPhone(cur.phone)}</span></div></div>
            <span className="rc-num text-right text-xs leading-tight text-rc-muted">{cur.when}<span className="block">{cur.day}</span></span>
          </div>
          <span className="self-start"><OutcomeBadge outcome={cur.outcome} variant="dot" /></span>
          {cur.len > 0 && <PlaybackProvider src="/api/ui-kit/tone" durationSec={cur.len}><WaveformPlayer seed={cur.id} bars={48} size="sm" /></PlaybackProvider>}
          <InfoBox>Demo summary for {cur.name}. The real panel shows the analysis summary and any QA flags.</InfoBox>
          <PanelSection label="How far Reconnect got"><StepList step={cur.step} /></PanelSection>
          <PanelSection label="QA checks"><QaList checks={checks(cur.qa)} /></PanelSection>
          <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--rc-border)]"><span className="rc-label">Next step</span><span className="text-sm font-medium">{cur.next}</span></div>
        </SidePanel>
      </WithSidePanel>

      <Section title="Script stepper">
        <div className="grid gap-6 md:grid-cols-3">
          <div><div className="rc-label mb-2">Live · number</div><ScriptStepper step={1} live /></div>
          <div><div className="rc-label mb-2">Ended · text sent</div><ScriptStepper step={3} /></div>
          <div><div className="rc-label mb-2">Booked · compact</div><ScriptStepper step={4} compact /></div>
        </div>
      </Section>

      <PlaybackProvider src="/api/ui-kit/tone" durationSec={106}>
        <div className="flex flex-col gap-4">
          <section aria-label="Recording" className="flex flex-col gap-2.5 rounded-rc-card border border-rc-border bg-rc-row-hover px-4 py-3.5"><WaveformPlayer seed="c4" markers={MARKERS} /></section>
          <Transcript turns={TURNS} tools={TOOLS} />
        </div>
      </PlaybackProvider>

      <Transcript turns={TURNS.slice(0, 5)} live title="Live call" />

      <UrlDrawer panel="demo" eyebrow="Booking" title="Casey & Robin Tran" footer={<><Button>Move</Button><Button variant="primary">Confirm</Button></>}>
        <div className="flex flex-col gap-4">
          <OutcomeBadge outcome="booked" />
          <KeyValues items={[["When", "Wed, Nov 26 · 3:00 PM PT"], ["Length", "10 min"], ["Phone", <span key="p" className="rc-num">{maskPhone("+18185550180")}</span>], ["Script", <ScriptTag key="s" variant="A" />]]} />
          <PanelSection label="Progress"><ScriptStepper step={4} /></PanelSection>
          <p className="m-0 text-[13px] text-rc-muted">Opened from the URL (<code className="font-mono">?panel=demo</code>). Esc, the backdrop or Close removes it; Back works too.</p>
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">Note<span className="flex h-9 items-center gap-2 rounded-rc-control border border-rc-border px-2.5 text-rc-muted"><Search className="size-3.5" aria-hidden="true" /><input className="flex-1 bg-transparent text-rc-text outline-none" placeholder="Add a note for Tal" /></span></label>
        </div>
      </UrlDrawer>
    </div>
  );
}
