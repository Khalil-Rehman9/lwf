import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getCallDetail } from "@/lib/queries";
import { ActionButton } from "@/components/action-form";
import { reingestAction, refetchRecordingAction } from "@/app/actions/calls";
import { Badge, Card, Empty, ErrorBox, PageHeader } from "@/components/ui";
import { OUTCOME_LABEL, OUTCOME_TONE, fmtDuration, human, money, pctText } from "@/components/format";
import { fmtPT } from "@/lib/time";

const QA_LABEL: Record<string, string> = { max_two_pushes: "Max two pushes", no_rates_quoted: "No rates quoted", identified_as_ai: "Identified as AI", banned_words_absent: "Banned words absent" };
const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (<div className="flex justify-between gap-3 py-1 text-sm"><dt className="text-muted">{k}</dt><dd className="text-right">{v ?? "—"}</dd></div>);
const t = (iso: string | null) => (iso ? fmtPT(iso) : "—");

export default async function CallDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const { id } = await params;
  let c: Awaited<ReturnType<typeof getCallDetail>>;
  try { c = await getCallDetail(s, id); } catch { return <ErrorBox>Could not load this call.</ErrorBox>; }
  if (!c) notFound();
  const manage = can(s.role, "calls_manage");
  const a = (c.analysis ?? {}) as Record<string, unknown>;
  const qa = (c.qaChecks ?? null) as Record<string, { pass: boolean; evidence?: string }> | null;
  return (
    <>
      <PageHeader title={<>Call with {c.homeowner}</>} sub={<><Link href="/calls" className="text-link hover:underline">All calls</Link> · {c.whenPT} PT</>}>
        {c.seeded && <Badge tone="info">Seeded</Badge>}<Badge tone={c.mode === "test" ? "info" : "bad"}>{c.mode === "test" ? "Test" : "Live"}</Badge>
        {c.outcome ? <Badge tone={OUTCOME_TONE[c.outcome] ?? "neutral"}>{OUTCOME_LABEL[c.outcome] ?? human(c.outcome)}</Badge> : <Badge>{human(c.status)}</Badge>}
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Recording" actions={manage && (<div className="flex gap-2"><ActionButton action={refetchRecordingAction} fields={{ id: c.id }} label="Re-fetch recording" /><ActionButton action={reingestAction} fields={{ id: c.id }} label="Re-ingest" /></div>)}>
            {c.hasRecording ? <audio controls preload="none" src={`/api/calls/${c.id}/recording`} className="w-full" /> : <Empty>No recording yet. {manage ? "Try Re-fetch recording." : ""}</Empty>}
          </Card>
          <Card title="Transcript">
            {c.transcript.length === 0 ? <Empty>No transcript yet. It arrives after the call ends.</Empty> : (
              <ol className="flex flex-col gap-2">
                {c.transcript.map((x, i) => (
                  <li key={i} className={`flex gap-3 text-sm ${x.role === "agent" ? "" : "flex-row-reverse"}`}>
                    <span className="w-14 shrink-0 text-xs tabular-nums text-muted">{x.timeInCallSecs != null ? fmtDuration(Math.round(x.timeInCallSecs)) : ""}</span>
                    <div className={`max-w-[80%] rounded-field px-3 py-1.5 ${x.role === "agent" ? "bg-br-bg" : "bg-card-muted"}`}><div className="text-xs font-medium text-muted">{x.role === "agent" ? "Reconnect" : "Homeowner"}</div>{x.message}</div>
                  </li>
                ))}
              </ol>
            )}
            {c.toolCalls.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border pt-3" aria-label="Tool calls">
                {c.toolCalls.map((x) => <span key={x.id} title={JSON.stringify(x.result ?? x.args ?? {}).slice(0, 300)} className="rounded-field border border-border bg-card-muted px-2 py-0.5 font-mono text-xs">{x.name} · {fmtPT(x.at, "h:mm:ss a")}</span>)}
              </div>
            )}
          </Card>
          <Card title="Analysis">
            {Object.keys(a).length === 0 ? <Empty>No analysis yet.</Empty> : (
              <dl>{["summary", "outcome", "use_case", "objection", "summary_line", "callback_note", "mobile_number"].map((k) => <KV key={k} k={human(k)} v={a[k] == null || a[k] === "" ? null : String(a[k])} />)}</dl>
            )}
          </Card>
          <Card title="Texts">
            {c.texts.length === 0 ? <Empty>No texts for this call.</Empty> : (
              <ul className="divide-y divide-border text-sm">{c.texts.map((x) => <li key={x.id} className="py-2"><div className="flex justify-between gap-2 text-xs text-muted"><span>{x.direction === "out" ? "To" : "From"} {x.to}</span><Badge tone={x.status === "failed" || x.status === "undelivered" ? "bad" : x.status === "delivered" ? "good" : "neutral"}>{human(x.status)}</Badge></div><p className="mt-1">{x.body}</p></li>)}</ul>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card title="QA checks">
            {!qa ? <Empty>Not graded (Reconnect did not speak).</Empty> : (
              <ul className="flex flex-col gap-2 text-sm">{Object.keys(QA_LABEL).map((k) => qa[k] && (
                <li key={k}><div className="flex items-center justify-between"><span>{QA_LABEL[k]}</span><Badge tone={qa[k].pass ? "good" : "bad"}>{qa[k].pass ? "Pass" : "Fail"}</Badge></div>{!qa[k].pass && qa[k].evidence && <p className="mt-0.5 text-xs text-muted">{qa[k].evidence}</p>}</li>
              ))}</ul>
            )}
          </Card>
          <Card title="Lead">
            <dl>
              <KV k="Name" v={<Link className="text-link hover:underline" href={`/leads/${c.lead.id}`}>{c.lead.name}</Link>} />
              <KV k="Address" v={`${c.lead.address}, ${c.lead.city} ${c.lead.zip}`} />
              <KV k="AVM" v={money(c.lead.avm)} /><KV k="Equity" v={money(c.lead.equity)} /><KV k="LTV" v={pctText(c.lead.ltv)} />
              <KV k="1st rate" v={c.lead.firstRate != null ? `${c.lead.firstRate}%` : "—"} /><KV k="Lender" v={c.lead.lender} />
              <KV k="Dialed number" v={<>{c.dialed.replace(" (test phone)", "")} {c.dialedLabel === "test phone" && <Badge tone="info">test phone</Badge>}</>} />
            </dl>
          </Card>
          <Card title="Call details">
            <dl>
              <KV k="Started" v={t(c.meta.startedAt)} /><KV k="Answered" v={t(c.meta.answeredAt)} /><KV k="Ended" v={t(c.meta.endedAt)} /><KV k="Length" v={fmtDuration(c.lengthSec)} />
              <KV k="Script" v={c.variant} /><KV k="Agent version" v={c.meta.agentVersion} /><KV k="Outcome source" v={human(c.meta.outcomeSource)} /><KV k="Ended by" v={human(c.meta.endedBy)} /><KV k="Source" v={human(c.source)} />
            </dl>
          </Card>
          <Card title="Booking">
            {c.bookings.length === 0 ? <Empty>No booking from this call.</Empty> : <ul className="text-sm">{c.bookings.map((b) => <li key={b.id} className="flex justify-between py-1"><span>{b.startAtPT}</span><Badge tone="good">{human(b.status)}</Badge></li>)}</ul>}
          </Card>
        </div>
      </div>
    </>
  );
}
