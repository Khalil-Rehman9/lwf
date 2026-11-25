import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { settingsView } from "@/lib/queries";
import { ActionForm, ToggleSwitch } from "@/components/action-form";
import { killSwitchAction, modeAction, smsAction, tenDlcAction, dialerAction, testNumbersAction, seedAction } from "@/app/actions/settings";
import { Badge, Card, ErrorBox, Label, PageHeader, Empty, inputCls, tableCls, tdCls, thCls } from "@/components/ui";
import { human } from "@/components/format";
import { fmtPT } from "@/lib/time";

const Row = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-3 last:border-0">
    <div className="max-w-xl"><div className="text-sm font-medium">{title}</div>{hint && <p className="text-xs text-muted">{hint}</p>}</div><div>{children}</div>
  </div>
);
const Num = ({ name, label, v, disabled, step }: { name: string; label: string; v: number; disabled: boolean; step?: string }) => (
  <Label>{label}<input name={name} type="number" step={step ?? "1"} defaultValue={v} disabled={disabled} className={`${inputCls} w-28 disabled:bg-card-muted`} /></Label>
);

export default async function SettingsPage() {
  const s = await getSession(); if (!s) redirect("/login");
  let v: Awaited<ReturnType<typeof settingsView>>;
  try { v = await settingsView(s); } catch { return <ErrorBox>Could not load settings.</ErrorBox>; }
  const admin = can(s.role, "dialer_links"); const st = v.settings;
  const killDisabled = st.killSwitch ? !can(s.role, "kill_switch_off") : !can(s.role, "kill_switch_on");
  const seedOk = can(s.role, "call_now");
  return (
    <>
      <PageHeader title="Settings" sub={`Signed in as ${s.username} (${s.role}). Controls you cannot use are disabled; the server checks again on every change.`} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card id="set-safety" title="Safety" className="xl:col-span-2">
          <Row title="Kill switch" hint="ON stops every dial and text. Operators and admins can turn it on; only admins can turn it off.">
            <ToggleSwitch action={killSwitchAction} on={st.killSwitch} label="Kill switch" danger disabled={killDisabled} title={killDisabled ? "Your role cannot change this" : undefined} confirm={st.killSwitch ? "Turn the kill switch OFF? Calls can dial again." : undefined} />
          </Row>
          <Row title="Outbound mode" hint="LIVE needs two layers: the mode below AND the OUTBOUND_MODE environment variable. Admin only.">
            <div className="flex flex-col items-end gap-1">
              <ToggleSwitch action={modeAction} on={st.mode === "live"} label="Live mode (database)" disabled={!can(s.role, "mode_live")} confirm={st.mode === "live" ? undefined : "Switch the database mode to LIVE?"} />
              <span className="text-xs text-muted">Environment: <Badge tone={v.env.outboundLive ? "bad" : "neutral"}>{v.env.outboundLive ? "live" : "test"}</Badge> · Effective: <Badge tone={v.effectiveMode === "live" ? "bad" : "info"}>{v.effectiveMode.toUpperCase()}</Badge></span>
            </div>
          </Row>
          <Row title="SMS sending" hint="Can only be turned on when every readiness check passes. Admin only.">
            <div className="flex flex-col items-end gap-1">
              <ToggleSwitch action={smsAction} on={st.smsEnabled} label="SMS sending" disabled={!can(s.role, "sms_toggle") || (!st.smsEnabled && !v.sms.ready)} title={!st.smsEnabled && !v.sms.ready ? "Readiness checks failed" : undefined} />
              <ToggleSwitch action={tenDlcAction} on={v.integrations.twilio.tenDlcApproved} label="10DLC approved" disabled={!can(s.role, "sms_toggle")} />
            </div>
          </Row>
          <ul className="mb-1 mt-1 grid gap-1 text-xs sm:grid-cols-2 lg:grid-cols-3" aria-label="SMS readiness">
            {v.sms.checks.map((c) => <li key={c.key} className="flex items-center gap-1.5"><Badge tone={c.ok ? "good" : "bad"}>{c.ok ? "OK" : "Missing"}</Badge><span className="text-fg-secondary">{c.detail}</span></li>)}
          </ul>
          <Row title="Team test numbers" hint="In TEST mode calls go only to these numbers. Stored in full, shown masked. Saving replaces the whole list, so enter every number (one per line).">
            <div className="flex flex-col items-end gap-2">
              <div className="flex flex-wrap justify-end gap-1">{st.testNumbers.length ? st.testNumbers.map((n, i) => <Badge key={i} tone="info">{n}</Badge>) : <span className="text-xs text-muted">{can(s.role, "show_numbers") ? "None set" : "Hidden for your role"}</span>}</div>
              {can(s.role, "test_numbers") && <ActionForm action={testNumbersAction} submit="Replace list" className="flex items-end gap-2"><textarea name="numbers" rows={3} aria-label="Team test numbers" placeholder={"(555) 555-0100\n(555) 555-0101"} className={`${inputCls} w-52`} /></ActionForm>}
            </div>
          </Row>
        </Card>

        <Card id="set-dialer" title="Dialer and links" className="xl:col-span-2">
          <ActionForm action={dialerAction} submit="Save dialer settings" variant="primary" disabled={!admin} reason="Admin only" className="flex flex-col items-start gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Num name="maxConcurrent" label="Max concurrent calls" v={st.maxConcurrent} disabled={!admin} /><Num name="minutesCapMonth" label="Minutes cap / month" v={st.minutesCapMonth} disabled={!admin} />
              <Num name="windowStartHour" label="Window start (hour PT)" v={st.windowStartHour} disabled={!admin} /><Num name="windowEndHour" label="Window end (hour PT)" v={st.windowEndHour} disabled={!admin} />
              <Num name="cooldownHours" label="Cooldown (hours)" v={st.cooldownHours} disabled={!admin} step="0.5" />
              <Num name="staleQueuedMin" label="Stale queued (min)" v={st.staleQueuedMin} disabled={!admin} /><Num name="staleInProgressMin" label="Stale in progress (min)" v={st.staleInProgressMin} disabled={!admin} />
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Label>Callback number<input name="callbackNumber" disabled={!admin} placeholder={st.callbackNumber !== "···" ? `${st.callbackNumber} (blank keeps it)` : "(555) 555-0100"} className={`${inputCls} w-56 disabled:bg-card-muted`} /></Label>
              <Label>Info link<input name="infoLink" type="url" disabled={!admin} defaultValue={st.infoLink} className={`${inputCls} w-72 disabled:bg-card-muted`} /></Label>
              <Label>Booking link<input name="bookingLink" type="url" disabled={!admin} defaultValue={st.bookingLink} className={`${inputCls} w-72 disabled:bg-card-muted`} /></Label>
            </div>
            {!admin && <p className="text-xs text-muted">Admin only. Values are read-only for your role.</p>}
          </ActionForm>
        </Card>

        <Card id="set-tests" title="Script tests">
          <p className="mb-3 text-xs text-muted">Reconnect talks to a simulated homeowner. No phone line, no real booking. The kill switch and mode still apply.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {([["warm", "Warm: books Thursday"], ["busy", "Busy: call back after 5"], ["hostile", "Hostile: take me off"], ["voicemail", "Voicemail greeting"]] as const).map(([p, label]) => (
              <ActionForm key={p} action={seedAction} submit="Run" disabled={!seedOk} className="flex flex-wrap items-center justify-between gap-2 rounded-field border border-border px-3 py-2.5" reason="Your role cannot place calls">
                <span className="basis-full text-sm font-medium">{label}</span><input type="hidden" name="persona" value={p} />
                <select name="variant" aria-label={`Script for ${label}`} disabled={!seedOk} className={inputCls}><option value="A">Script A</option><option value="B">Script B</option></select>
              </ActionForm>
            ))}
          </div>
        </Card>

        <Card id="set-integrations" title="Integrations">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted">ElevenLabs</dt><dd><Badge tone={v.integrations.elevenlabs.configured ? "good" : "bad"}>{v.integrations.elevenlabs.configured ? "Configured" : "Not configured"}</Badge>{v.env.mock && <> <Badge tone="warn">Mock providers</Badge></>}</dd>
            <dt className="text-muted">Agent A / B</dt><dd className="tabular-nums">{v.integrations.elevenlabs.agentA ?? "—"} / {v.integrations.elevenlabs.agentB ?? "—"}</dd>
            <dt className="text-muted">Phone number ID</dt><dd className="tabular-nums">{v.integrations.elevenlabs.phoneNumberId ?? "—"}</dd>
            <dt className="text-muted">Twilio</dt><dd><Badge tone={v.integrations.twilio.configured ? "good" : "bad"}>{v.integrations.twilio.configured ? "Configured" : "Not configured"}</Badge></dd>
            <dt className="text-muted">Account SID</dt><dd className="tabular-nums">{v.integrations.twilio.accountSid ?? "—"}</dd>
            <dt className="text-muted">Messaging service</dt><dd className="tabular-nums">{v.integrations.twilio.messagingService ?? "—"}</dd>
            <dt className="text-muted">10DLC</dt><dd><Badge tone={v.integrations.twilio.tenDlcApproved ? "good" : "warn"}>{v.integrations.twilio.tenDlcApproved ? "Approved" : "Not approved"}</Badge></dd>
            <dt className="text-muted">Dialer (env)</dt><dd><Badge tone={v.env.dialerEnabled ? "good" : "neutral"}>{v.env.dialerEnabled ? "Enabled" : "Off"}</Badge></dd>
          </dl>
          <p className="mt-3 text-xs text-muted">IDs are masked. Secrets are never shown.</p>
        </Card>

        <Card id="set-agent" title="Agent versions" className="xl:col-span-2">
          {!can(s.role, "agent_versions") ? <Empty>Admin only.</Empty> : v.agentVersions.length === 0 ? <Empty>No agent versions yet. Run the agent sync.</Empty> : (
            <table className={tableCls}>
              <thead><tr>{["Script", "Version", "Prompt hash", "Agent", "Created (PT)", "State"].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
              <tbody>{v.agentVersions.map((a) => (
                <tr key={a.id}><td className={tdCls}>{a.variant}</td><td className={tdCls}>{a.version}</td><td className={`${tdCls} font-mono text-xs`}>{a.promptHash}</td><td className={`${tdCls} tabular-nums`}>{a.elevenAgentId ?? "—"}</td><td className={tdCls}>{fmtPT(a.at)}</td><td className={tdCls}>{a.active ? <Badge tone="good">Active</Badge> : <Badge>{human("previous")}</Badge>}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
