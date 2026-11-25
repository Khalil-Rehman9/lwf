import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { MessageSquare, Play, Power, ShieldCheck, Smile, Clock, Frown, Voicemail } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can, MATRIX, type Permission, type Role } from "@/lib/rbac";
import { settingsView } from "@/lib/queries";
import { settingsExtras } from "@/lib/read-settings";
import { LIVE_CONFIRM_WORD } from "@/lib/actions-core";
import { fmtPT, ptParts } from "@/lib/time";
import { dayLabelPT } from "@/lib/format-pt";
import { DataTable, Meter, OutcomeBadge, Pill, ScriptTag, Td, Th, Tr } from "@/components/rc";
import { ActButton, ActForm } from "@/components/rc/action";
import { ConfirmModal } from "@/components/admin/confirm-modal";
import { Avatar, ErrorNote, Mark, PageTitle, Ring } from "@/components/admin/bits";
import { killSwitchAction, modeAction, smsAction, tenDlcAction, dialerAction, testNumbersAction, seedAction } from "@/app/actions/settings";

export const dynamic = "force-dynamic";

const hour12 = (h: number) => (h % 24 === 0 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);
const inputCls = "h-9 w-full min-w-0 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 font-mono text-sm outline-none focus:ring-2 focus:ring-rc-ink disabled:bg-rc-subtle disabled:text-rc-text-2";
const Card = ({ id, children, className = "" }: { id?: string; children: ReactNode; className?: string }) => (
  <section id={id} className={`min-w-0 scroll-mt-4 rounded-rc-card border border-rc-border bg-rc-surface p-4 ${className}`}>{children}</section>
);
const H2 = ({ children, sub, aside }: { children: ReactNode; sub?: ReactNode; aside?: ReactNode }) => (
  <header className="mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1"><h2 className="m-0 text-base font-semibold">{children}</h2>{sub && <span className="flex-1 text-xs text-rc-muted">{sub}</span>}{aside}</header>
);
function Field({ label, unit, children }: { label: string; unit?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium">
      {label}
      <span className="relative flex items-center">{children}{unit && <span className="pointer-events-none absolute right-2.5 text-xs font-normal text-rc-muted">{unit}</span>}</span>
    </label>
  );
}

const PERSONAS = [
  { key: "warm", name: "Warm", sub: "Agrees to a text and books Thursday", icon: Smile },
  { key: "busy", name: "Busy", sub: "Asks to be called back after 5", icon: Clock },
  { key: "hostile", name: "Hostile", sub: "Says “take me off your list”", icon: Frown },
  { key: "voicemail", name: "Voicemail", sub: "Greeting, then the beep", icon: Voicemail },
] as const;
const RULES: { label: string; perms: Permission[] }[] = [
  { label: "Place calls (New call, Call now)", perms: ["call_now"] },
  { label: "Turn kill switch on", perms: ["kill_switch_on"] },
  { label: "Turn kill switch off", perms: ["kill_switch_off"] },
  { label: "Live mode · SMS · test numbers", perms: ["mode_live", "sms_toggle", "test_numbers"] },
  { label: "Remove a number from Do not call", perms: ["dnc_delete"] },
];
const ROLES: Role[] = ["admin", "operator", "viewer"];
const allowed = (role: Role, perms: Permission[]) => perms.every((p) => MATRIX[p].includes(role));

export default async function SettingsPage() {
  const s = await getSession(); if (!s) redirect("/login");
  const now = new Date();
  const [v, x] = await Promise.all([settingsView(s).catch(() => null), settingsExtras(s, now).catch(() => null)]);
  if (!v || !x) return <div className="flex flex-col gap-4"><PageTitle title="Settings" /><ErrorNote>Could not load settings. Refresh to try again.</ErrorNote></div>;
  const st = v.settings; const admin = can(s.role, "dialer_links");
  const isLive = v.effectiveMode === "live"; const dbLive = st.mode === "live";
  const readyN = x.ready.filter((r) => r.ok).length; const notReady = x.ready.filter((r) => !r.ok);
  const killDisabled = st.killSwitch ? !can(s.role, "kill_switch_off") : !can(s.role, "kill_switch_on");
  const smsOk = v.sms.checks.filter((c) => c.ok).length;
  const nowHour = ptParts(now).hour; const minutesShare = st.minutesCapMonth > 0 ? x.minutesUsed / st.minutesCapMonth : 0;
  const nextMonth = fmtPT(new Date(now.getFullYear(), now.getMonth() + 1, 2), "MMM 1");
  const liveBlock = !can(s.role, "mode_live") ? "Admin only" : !v.env.outboundLive ? "Set OUTBOUND_MODE=live on the server first" : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Settings" sub={`Only admins can change Safety. Every change is written to the audit log. Signed in as ${s.username} (${s.role}).`} />

      {/* ---------- Safety ---------- */}
      <div id="set-safety" className="flex scroll-mt-4 flex-col gap-4">
        <Card>
          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-[240px] flex-1">
              <div className="rc-label">Outbound mode</div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-[26px] font-semibold leading-tight">{isLive ? "Live" : "Test"}</span>
                {isLive ? <Pill tone="danger">Calling real homeowners</Pill> : <Pill tone="warning" dashed>Team phones only</Pill>}
              </div>
              <p className="mb-0 mt-1 text-sm text-rc-text-2">{isLive ? "Calls and texts go to the homeowners on running campaigns." : "Every call and text goes to a team test number, whatever lead is picked."}</p>
            </div>
            <div role="group" aria-label="Outbound mode" className="inline-flex gap-1 rounded-rc-control border border-rc-border bg-rc-canvas p-[3px]">
              {dbLive
                ? <ActButton action={modeAction} fields={{ on: "false" }} disabled={!can(s.role, "mode_live")} title={!can(s.role, "mode_live") ? "Admin only" : undefined} variant="ghost">Switch to test</ActButton>
                : <span className="inline-flex h-[30px] items-center rounded-[6px] bg-rc-surface px-3 text-[13px] font-semibold shadow-[0_0_0_1px_var(--rc-border)]" aria-current="true">Test</span>}
              {dbLive
                ? <span className="inline-flex h-[30px] items-center rounded-[6px] bg-rc-surface px-3 text-[13px] font-semibold text-rc-danger-text shadow-[0_0_0_1px_var(--rc-border)]" aria-current="true">Live</span>
                : <ConfirmModal action={modeAction} fields={{ on: "true" }} disabled={!!liveBlock} disabledReason={liveBlock} trigger="Live…" triggerVariant="ghost" triggerClass="!text-rc-danger-text"
                    title="Switch to live?" field={{ kind: "word", name: "confirm", label: `Type ${LIVE_CONFIRM_WORD} to confirm`, word: LIVE_CONFIRM_WORD }} cancel="Stay in Test" confirm="Switch to live">
                    <p className="m-0">Reconnect will start calling <b className="text-rc-text">real homeowners</b> on running campaigns.{" "}
                      {notReady.length > 0 ? <span className="text-rc-danger-text">{notReady.length} check{notReady.length > 1 ? "s aren’t" : " isn’t"} done: {notReady.map((r) => r.title).join(", ")}.</span> : "Every ready-for-live check is done."}
                      {" "}{st.smsEnabled ? "Calls and texts can go out." : "Calls can go out; texts will stay waiting."}</p>
                  </ConfirmModal>}
            </div>
          </div>
          {liveBlock && !dbLive && <p className="mb-0 mt-2 text-right text-xs text-rc-muted">{liveBlock}.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[10px] bg-rc-subtle px-3 py-2 text-xs text-rc-text-2">
            <span>Live needs two switches:</span>
            <Pill tone={dbLive ? "danger" : "neutral"}>Database · {st.mode}</Pill>
            <Pill tone={v.env.outboundLive ? "danger" : "neutral"}><span className="font-mono">OUTBOUND_MODE</span> env · {v.env.outboundLive ? "live" : "test"}</Pill>
            <span className="ml-auto">Effective: <b className="font-mono text-rc-text">{v.effectiveMode.toUpperCase()}</b></span>
          </div>

          <div className="mt-4 rounded-[10px] border border-rc-border-soft p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold">Ready for live?</h3><span className="rc-num text-xs text-rc-muted">{readyN} of {x.ready.length}</span></div>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {x.ready.map((r) => (
                <li key={r.key} className="flex items-start gap-2.5">
                  <span className="mt-px"><Mark kind={r.ok ? "ok" : "fail"} /></span>
                  <span className="min-w-0"><span className="block text-[13px] font-medium">{r.title}<span className="sr-only">{r.ok ? ": done" : ": not done"}</span></span><span className="block text-xs text-rc-muted">{r.detail}</span></span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-4">
            <h3 className="m-0 mb-2 text-sm font-semibold">Team test numbers</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {st.testNumbers.length ? st.testNumbers.map((n, i) => <span key={i} className="rc-num inline-flex h-7 items-center rounded-full border border-rc-border px-2.5 text-xs">{n}</span>)
                : <span className="text-xs text-rc-muted">{can(s.role, "show_numbers") ? "None set" : "Hidden for your role"}</span>}
            </div>
            {can(s.role, "test_numbers") ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-[13px] text-rc-text-2 underline">Replace the list</summary>
                <ActForm action={testNumbersAction} submit="Replace list" className="mt-2 flex max-w-md flex-col gap-2">
                  <textarea name="numbers" rows={3} aria-label="Team test numbers, one per line" placeholder={"(555) 555-0100\n(555) 555-0101"} className="rounded-rc-control border border-rc-border px-2.5 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-rc-ink" />
                  <span className="text-xs text-rc-muted">Stored in full, shown masked. Saving replaces the whole list, so enter every number (one per line).</span>
                </ActForm>
              </details>
            ) : <p className="mb-0 mt-2 text-xs text-rc-muted">Admin only.</p>}
          </div>
        </Card>

        <Card className={st.killSwitch ? "border-rc-ink" : "border-[#F1C9C9]"}>
          <div className="flex items-center gap-2"><Power className="size-4" aria-hidden="true" /><h2 className="m-0 flex-1 text-base font-semibold">Kill switch</h2><span className={`font-mono text-xs font-semibold ${st.killSwitch ? "text-rc-danger-text" : ""}`}>{st.killSwitch ? "ON" : "OFF"}</span></div>
          <p className="mb-3 mt-1 text-[13px] text-rc-text-2">Stops every call and text at once, including calls in progress. Operators and admins can turn it on. Only an admin can turn it off.</p>
          {st.killSwitch
            ? <ActButton action={killSwitchAction} fields={{ on: "false" }} variant="primary" size="md" className="w-full" disabled={killDisabled} title={killDisabled ? "Admin only" : undefined} confirm="Turn the kill switch OFF? Calls can dial again.">Turn kill switch off</ActButton>
            : <ActButton action={killSwitchAction} fields={{ on: "true" }} variant="danger-solid" size="md" className="w-full" disabled={killDisabled} title={killDisabled ? "Your role cannot change this" : undefined}>Stop everything now</ActButton>}
          {killDisabled && <p className="mb-0 mt-2 text-xs text-rc-muted">{st.killSwitch ? "Admin only." : "Your role cannot change this."}</p>}
        </Card>

        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="size-4" aria-hidden="true" /><h2 className="m-0 flex-1 text-base font-semibold">SMS sending</h2>
            <Pill tone={st.smsEnabled ? "success" : "neutral"}>{st.smsEnabled ? "On" : "Off"}</Pill>
            <ActButton action={smsAction} fields={{ on: st.smsEnabled ? "false" : "true" }} disabled={!can(s.role, "sms_toggle") || (!st.smsEnabled && !v.sms.ready)}
              title={!can(s.role, "sms_toggle") ? "Admin only" : !st.smsEnabled && !v.sms.ready ? "Readiness checks failed" : undefined}>{st.smsEnabled ? "Turn off" : "Turn on"}</ActButton>
          </div>
          <p className="mb-3 mt-1 text-[13px] text-rc-text-2">{st.smsEnabled ? "On · texts Reconnect promises are sent." : v.sms.ready ? "Off · every readiness check passes; an admin can turn it on." : "Off · can’t turn on until every readiness check passes. Texts are logged, not sent."}</p>
          <div className="flex items-center gap-3 text-xs text-rc-muted"><span>Readiness</span><Meter value={smsOk / v.sms.checks.length} className="flex-1" label="SMS readiness" /><span className="rc-num">{smsOk} of {v.sms.checks.length}</span></div>
          <ul className="m-0 mt-2.5 flex list-none flex-col gap-2 p-0">
            {v.sms.checks.map((c) => (
              <li key={c.key} className="flex items-center gap-2.5 text-[13px]"><Mark kind={c.ok ? "ok" : "fail"} /><span className="flex-1">{c.detail}</span><span className={`font-mono text-[11px] ${c.ok ? "text-rc-success-text" : "text-rc-danger-text"}`}>{c.ok ? "OK" : "MISSING"}</span></li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rc-border-soft pt-3 text-[13px]">
            <span className="flex-1">10DLC campaign approved</span>
            <ActButton action={tenDlcAction} fields={{ on: v.integrations.twilio.tenDlcApproved ? "false" : "true" }} disabled={!can(s.role, "sms_toggle")} title={!can(s.role, "sms_toggle") ? "Admin only" : undefined}>
              {v.integrations.twilio.tenDlcApproved ? "Mark not approved" : "Mark approved"}
            </ActButton>
          </div>
        </Card>

        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 flex-1 text-base font-semibold">Dialer</h2>
            <Pill tone={v.env.dialerEnabled ? "success" : "neutral"}>{v.env.dialerEnabled ? "On" : "Off"}</Pill>
          </div>
          <p className="mb-0 mt-1 text-[13px] text-rc-text-2">{v.env.dialerEnabled ? "On" : "Off"} · {st.maxConcurrent} line{st.maxConcurrent > 1 ? "s" : ""} · {hour12(st.windowStartHour)}–{hour12(st.windowEndHour)} PT. Set by <span className="font-mono">DIALER_ENABLED</span> on the server; campaigns only dial while it is on.</p>
        </Card>
      </div>

      {/* ---------- Dialer & links ---------- */}
      <Card id="set-dialer">
        <H2 sub="Changes apply to the next dial">Dialer &amp; links</H2>
        <div className="mb-4 flex flex-wrap items-center gap-5 rounded-[10px] bg-rc-subtle p-3.5">
          <div className="min-w-[260px] flex-1">
            <div className="rc-label mb-2">Calling window · PT</div>
            <div role="img" aria-label={`Calls between ${hour12(st.windowStartHour)} and ${hour12(st.windowEndHour)} PT; now ${hour12(nowHour)}`} className="flex gap-[3px]">
              {Array.from({ length: 24 }, (_, h) => {
                const on = h >= st.windowStartHour && h < st.windowEndHour;
                return <span key={h} className={`h-6 flex-1 rounded-[3px] ${on ? "bg-rc-ink" : "bg-rc-track"} ${h === nowHour ? "outline outline-2 outline-offset-1 outline-rc-success" : ""}`} />;
              })}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[10px] text-rc-muted" aria-hidden="true"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>12 AM</span></div>
          </div>
          <div className="flex items-center gap-3">
            <Ring value={minutesShare} size={44} stroke={5} color={minutesShare >= 0.9 ? "var(--rc-danger)" : "var(--rc-ink)"} label={`${x.minutesUsed} of ${st.minutesCapMonth} minutes used this month`} />
            <div><div className="rc-label">Minutes · this month ({fmtPT(now, "MMM")})</div><div className="rc-num"><span className="text-xl">{x.minutesUsed.toLocaleString("en-US")}</span> <span className="text-xs text-rc-muted">of {st.minutesCapMonth.toLocaleString("en-US")}</span></div><div className="text-xs text-rc-muted">resets {nextMonth}</div></div>
          </div>
        </div>
        {(() => {
          const fields = (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Max concurrent calls" unit="lines"><input name="maxConcurrent" type="number" min={1} max={50} defaultValue={st.maxConcurrent} disabled={!admin} className={inputCls} /></Field>
              <Field label="Minutes cap / month" unit="min"><input name="minutesCapMonth" type="number" min={0} defaultValue={st.minutesCapMonth} disabled={!admin} className={inputCls} /></Field>
              <Field label="Window start (hour PT)" unit={hour12(st.windowStartHour)}><input name="windowStartHour" type="number" min={0} max={23} defaultValue={st.windowStartHour} disabled={!admin} className={inputCls} /></Field>
              <Field label="Window end (hour PT)" unit={hour12(st.windowEndHour)}><input name="windowEndHour" type="number" min={1} max={24} defaultValue={st.windowEndHour} disabled={!admin} className={inputCls} /></Field>
              <Field label="Cooldown between tries" unit="hours"><input name="cooldownHours" type="number" step="0.5" min={0} defaultValue={st.cooldownHours} disabled={!admin} className={inputCls} /></Field>
              <Field label="Stale if queued for" unit="min"><input name="staleQueuedMin" type="number" min={1} max={120} defaultValue={st.staleQueuedMin} disabled={!admin} className={inputCls} /></Field>
              <Field label="Stale if in progress for" unit="min"><input name="staleInProgressMin" type="number" min={1} max={240} defaultValue={st.staleInProgressMin} disabled={!admin} className={inputCls} /></Field>
              <Field label="Callback number"><input name="callbackNumber" inputMode="tel" autoComplete="off" disabled={!admin} placeholder={st.callbackNumber !== "···" ? `${st.callbackNumber} (blank keeps it)` : "(555) 555-0100"} className={inputCls} /></Field>
              <div className="sm:col-span-2"><Field label="Info link"><input name="infoLink" type="url" disabled={!admin} defaultValue={st.infoLink} className={`${inputCls} font-sans`} /></Field></div>
              <div className="sm:col-span-2"><Field label="Booking link"><input name="bookingLink" type="url" disabled={!admin} defaultValue={st.bookingLink} className={`${inputCls} font-sans`} /></Field></div>
            </div>
          );
          const saved = <p className="m-0 text-xs text-rc-muted">{x.dialerSaved ? `Saved by ${x.dialerSaved.actor} · ${fmtPT(x.dialerSaved.at, "MMM d h:mm a")} PT` : "Not changed yet (defaults)."}</p>;
          return admin
            ? <ActForm action={dialerAction} submit="Save dialer settings" className="flex flex-col gap-3">{fields}{saved}</ActForm>
            : <div className="flex flex-col gap-3">{fields}{saved}<p className="m-0 text-xs text-rc-muted">Admin only. Values are read-only for your role.</p></div>;
        })()}
      </Card>

      {/* ---------- Agent ---------- */}
      <Card id="set-agent">
        <H2 sub="Versions sync from ElevenLabs · booked rate is finished calls in the last 30 days, seeded demo calls left out">Agent</H2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {x.bookedRate.map((b) => (
            <div key={b.variant} className="flex items-start gap-3 rounded-[10px] border border-rc-border-soft p-3">
              <ScriptTag variant={b.variant} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{b.variant === "A" ? "Text first" : "Book first"}</div>
                <div className="text-xs text-rc-muted">{b.variant === "A" ? "Asks to text a 2-line summary, then offers Tal’s times" : "Offers two times with Tal straight away"}</div>
                <div className="mt-2 flex items-center gap-2"><Meter value={(b.rate ?? 0) / 100} color="var(--rc-ink)" className="flex-1" label={`Script ${b.variant} booked rate`} /><span className="rc-num text-xs">{b.rate == null ? "—" : `${b.rate}%`} booked</span></div>
                <div className="rc-num mt-0.5 text-[11px] text-rc-muted">{b.booked} of {b.calls} calls · last 30 days</div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3">
          {!can(s.role, "agent_versions") ? <p className="m-0 text-xs text-rc-muted">Agent versions: admin only.</p> : (
            <DataTable label="Agent versions">
              <thead><tr><Th>Script</Th><Th>Version</Th><Th>Prompt hash</Th><Th>Agent</Th><Th>Created (PT)</Th><Th>State</Th></tr></thead>
              <tbody>
                {v.agentVersions.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-rc-muted">No agent versions yet. Run the agent sync.</td></tr>}
                {v.agentVersions.map((a) => (
                  <Tr key={a.id}><Td><ScriptTag variant={a.variant} /></Td><Td mono>{a.version}</Td><Td mono>{a.promptHash}</Td><Td mono>{a.elevenAgentId ?? "—"}</Td><Td mono>{fmtPT(a.at, "MMM d · h:mm a")}</Td>
                    <Td>{a.active ? <Pill tone="success" icon={<span className="size-1.5 rounded-full bg-rc-success" />}>Active</Pill> : <Pill>Previous</Pill>}</Td></Tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </div>
      </Card>

      {/* ---------- Integrations ---------- */}
      <Card id="set-integrations">
        <span id="integrations" className="block scroll-mt-4" aria-hidden="true" />
        <H2 sub="IDs are masked. Secrets are never shown.">Integrations</H2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <IntCard tile="11" name="ElevenLabs" ok={v.integrations.elevenlabs.configured} okText="Configured" badText="Not configured" extra={v.env.mock ? <Pill tone="warning">Mock providers</Pill> : null}
            rows={[["Agent A", v.integrations.elevenlabs.agentA], ["Agent B", v.integrations.elevenlabs.agentB], ["Phone number ID", v.integrations.elevenlabs.phoneNumberId]]} />
          <IntCard tile="Tw" name="Twilio" ok={v.integrations.twilio.configured} okText="Configured" badText="Not configured"
            rows={[["Account SID", v.integrations.twilio.accountSid], ["Messaging service", v.integrations.twilio.messagingService], ["Voice webhook", x.voiceWebhookAt ? `${dayLabelPT(x.voiceWebhookAt, now)} ${fmtPT(x.voiceWebhookAt, "h:mm a")}` : "never received"]]} />
          <IntCard tile="10" name="10DLC registration" ok={v.integrations.twilio.tenDlcApproved} okText="Approved" badText="Not approved"
            rows={[["Status", v.integrations.twilio.tenDlcApproved ? "Marked approved by an admin" : "Waiting · an admin marks it approved in Safety"]]}
            note="Texts stay queued until this is approved." />
          <IntCard tile="⏻" name="Dialer (env)" ok={v.env.dialerEnabled} okText="On" badText="Off" neutralBad
            rows={[["DIALER_ENABLED", v.env.dialerEnabled ? "true" : "false"], ["OUTBOUND_MODE", v.env.outboundLive ? "live" : "test"]]} />
        </div>
      </Card>

      {/* ---------- Script tests ---------- */}
      <Card id="set-tests">
        <H2>Script tests</H2>
        <p className="mb-3 mt-0 text-[13px] text-rc-text-2">Reconnect talks to a simulated homeowner. No phone line, no real booking. The kill switch and mode still apply. Runs never show in Calls.</p>
        <ul className="m-0 flex list-none flex-col divide-y divide-rc-border-soft p-0">
          {PERSONAS.map((p) => {
            const last = x.scriptTests[p.key]; const Icon = p.icon;
            return (
              <li key={p.key} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="inline-flex size-8 items-center justify-center rounded-full bg-rc-subtle"><Icon className="size-4 text-rc-text-2" aria-hidden="true" /></span>
                <span className="min-w-[160px] flex-1"><span className="block text-sm font-medium">{p.name}</span><span className="block text-xs text-rc-muted">{p.sub}</span></span>
                <span className="flex items-center gap-1.5 text-xs text-rc-muted">
                  {last ? <><OutcomeBadge outcome={last.outcome} status={last.status} short /><span className="rc-num">{dayLabelPT(last.at, now)}</span></> : <Pill>Not run yet</Pill>}
                </span>
                <ActForm action={seedAction} fields={{ persona: p.key }} submit="Run" variant="secondary" className="flex items-center gap-2" disabledReason={can(s.role, "call_now") ? undefined : "Your role cannot run script tests"}>
                  <span role="radiogroup" aria-label={`Script for ${p.name}`} className="inline-flex rounded-rc-control border border-rc-border bg-rc-canvas p-[3px]">
                    {(["A", "B"] as const).map((vv) => (
                      <label key={vv} className="cursor-pointer">
                        <input type="radio" name="variant" value={vv} defaultChecked={vv === "A"} disabled={!can(s.role, "call_now")} className="peer sr-only" />
                        <span className="inline-flex h-6 w-7 max-md:h-11 max-md:w-11 items-center justify-center rounded-[5px] font-mono text-xs font-semibold text-rc-text-2 peer-checked:bg-rc-surface peer-checked:text-rc-text peer-checked:shadow-[0_0_0_1px_var(--rc-border)] peer-focus-visible:ring-2 peer-focus-visible:ring-rc-ink">{vv}</span>
                      </label>
                    ))}
                  </span>
                </ActForm>
              </li>
            );
          })}
        </ul>
        {!can(s.role, "call_now") && <p className="mb-0 mt-2 text-xs text-rc-muted">Your role cannot place calls; the server refuses a run.</p>}
        <p className="mb-0 mt-2 inline-flex items-center gap-1 text-xs text-rc-muted"><Play className="size-3" aria-hidden="true" />Last result per persona comes from the latest simulated run.</p>
      </Card>

      {/* ---------- Team & access ---------- */}
      <Card id="set-team" className="!p-0">
        <div className="p-4 pb-3"><H2 sub="Users and roles come from the users table. New users are added by an admin script for now.">Team &amp; access</H2></div>
        {x.users ? (
          <table className="w-full border-collapse text-sm" aria-label="Users">
            <thead><tr><Th>Username</Th><Th>Role</Th></tr></thead>
            <tbody>{x.users.map((u) => (
              <tr key={u.username}><Td><span className="inline-flex items-center gap-2"><Avatar name={u.username} size={26} /><span className="font-mono">{u.username}</span></span></Td><Td><span className="rounded-full border border-rc-border bg-rc-subtle px-2 py-0.5 font-mono text-xs">{u.role}</span></Td></tr>
            ))}</tbody>
          </table>
        ) : <p className="m-0 border-t border-rc-border-soft px-4 py-3 text-xs text-rc-muted">The user list is admin only.</p>}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" aria-label="What each role can do">
            <thead><tr><Th>Can</Th>{ROLES.map((r) => <Th key={r} align="center"><span className="font-mono normal-case">{r}</span></Th>)}</tr></thead>
            <tbody>{RULES.map((rule) => (
              <tr key={rule.label}><Td>{rule.label}</Td>{ROLES.map((r) => <Td key={r} align="center">{allowed(r, rule.perms) ? <span className="inline-flex"><Mark kind="ok" /><span className="sr-only">yes</span></span> : <span className="text-rc-faint">—<span className="sr-only">no</span></span>}</Td>)}</tr>
            ))}</tbody>
          </table>
        </div>
        <p className="m-0 px-4 py-3 text-xs text-rc-muted">Only rules the app already enforces are shown. The server checks the role again on every change. <span className="font-mono">viewer</span> is the role that cannot place calls.</p>
      </Card>

      <p className="m-0 flex items-center gap-1.5 text-xs text-rc-muted"><ShieldCheck className="size-3.5" aria-hidden="true" />Who changed what: {can(s.role, "audit_view") ? <Link href="/health#audit" className="underline">Audit log</Link> : "the audit log (admin only)"}.</p>
    </div>
  );
}

function IntCard({ tile, name, ok, okText, badText, rows, note, extra, neutralBad }: { tile: string; name: string; ok: boolean; okText: string; badText: string; rows: [string, string | null][]; note?: string; extra?: ReactNode; neutralBad?: boolean }) {
  return (
    <div className="rounded-[10px] border border-rc-border-soft p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="inline-flex size-7 items-center justify-center rounded-[7px] bg-rc-ink font-mono text-[11px] font-semibold text-rc-on-ink">{tile}</span>
        <span className="flex-1 text-sm font-semibold">{name}</span>{extra}
        <Pill tone={ok ? "success" : neutralBad ? "neutral" : "danger"} icon={<span className={`size-1.5 rounded-full ${ok ? "bg-rc-success" : neutralBad ? "bg-rc-faint" : "bg-rc-danger"}`} />}>{ok ? okText : badText}</Pill>
      </div>
      <dl className="m-0 flex flex-col gap-1.5 text-[13px]">
        {rows.map(([k, val]) => <div key={k} className="flex items-baseline justify-between gap-3"><dt className={`text-rc-muted ${/^[A-Z_]+$/.test(k) ? "font-mono text-xs" : ""}`}>{k}</dt><dd className="m-0 text-right font-mono text-xs">{val ?? "—"}</dd></div>)}
      </dl>
      {note && <p className="mb-0 mt-2 text-xs text-rc-muted">{note}</p>}
    </div>
  );
}
