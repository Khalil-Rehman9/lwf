import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { healthView, auditLogView } from "@/lib/queries";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Card, Empty, ErrorBox, PageHeader, Stat, TableWrap, tableCls, tdCls, thCls } from "@/components/ui";
import { human } from "@/components/format";

export default async function HealthPage() {
  const s = await getSession(); if (!s) redirect("/login");
  if (!can(s.role, "health_view")) return <ErrorBox>Your role cannot view system health.</ErrorBox>;
  let h: Awaited<ReturnType<typeof healthView>>;
  try { h = await healthView(s); } catch { return <ErrorBox>Could not load health data.</ErrorBox>; }
  const audit = can(s.role, "audit_view") ? await auditLogView(s, { limit: 50 }).catch(() => null) : null;
  const age = (m: number | null) => (m == null ? "never" : m < 1 ? "just now" : m < 120 ? `${m} min ago` : `${Math.round(m / 60)} h ago`);
  return (
    <>
      <AutoRefresh seconds={30} />
      <PageHeader title="Health" sub="Webhooks, cron jobs and errors. Refreshes every 30 seconds."><Badge tone={h.ok ? "good" : "bad"}>{h.ok ? "All clear" : `${h.alerts.length} alert${h.alerts.length > 1 ? "s" : ""}`}</Badge></PageHeader>
      {h.alerts.length > 0 && <ul className="mb-4 flex flex-col gap-2" aria-label="Alerts">{h.alerts.map((a) => <li key={a.code + a.message}><ErrorBox>{a.message}</ErrorBox></li>)}</ul>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Mode" value={h.mode.toUpperCase()} /><Stat label="Kill switch" value={h.killSwitch ? "ON" : "Off"} /><Stat label="Dialer" value={h.dialerEnabled ? "On" : "Off"} />
        <Stat label="Active calls" value={h.calls.active} /><Stat label="Stale calls" value={h.calls.stale} /><Stat label="Errors (24h)" value={h.errors24h.total} sub={`${h.errors24h.callsFailed} failed · ${h.errors24h.callsTimedOut} timed out · ${h.errors24h.smsFailed} SMS · ${h.errors24h.cronFailed} cron`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Last webhook per provider (alert after ${h.silenceThresholdMin} min of silence with active calls)`}>
          <ul className="divide-y divide-border text-sm">{h.webhooks.map((w) => <li key={w.provider} className="flex justify-between py-2"><span>{w.provider}</span><span className="text-muted">{w.lastAtPT ? `${w.lastAtPT} PT · ` : ""}{age(w.ageMin)}</span></li>)}</ul>
        </Card>
        <Card title="Cron jobs">
          <ul className="divide-y divide-border text-sm">{h.cron.map((c) => (
            <li key={c.name} className="flex items-center justify-between gap-2 py-2"><span>{c.name}</span><span className="flex items-center gap-2 text-muted">{c.lastStartedAtPT ? `${c.lastStartedAtPT} PT · ${age(c.ageMin)}` : "never run"}{c.ok != null && <Badge tone={c.ok ? "good" : "bad"} title={c.error ?? undefined}>{c.ok ? "OK" : "Failed"}</Badge>}</span></li>
          ))}</ul>
        </Card>
      </div>
      {audit && (
        <div className="mt-4">
          <h2 className="mb-2 text-sm font-semibold">Audit log (latest 50, admin)</h2>
          {audit.length === 0 ? <Empty>No audit entries.</Empty> : (
            <TableWrap><table className={tableCls}><thead><tr>{["When (PT)", "Actor", "Action", "Entity"].map((x) => <th key={x} scope="col" className={thCls}>{x}</th>)}</tr></thead>
              <tbody>{audit.map((a) => <tr key={a.id}><td className={`${tdCls} whitespace-nowrap tabular-nums`}>{a.atPT}</td><td className={tdCls}>{a.actor}</td><td className={tdCls}>{human(a.action)}</td><td className={`${tdCls} text-xs text-muted`}>{a.entity}</td></tr>)}</tbody></table></TableWrap>
          )}
        </div>
      )}
    </>
  );
}
