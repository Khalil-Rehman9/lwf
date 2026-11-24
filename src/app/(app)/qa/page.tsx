import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { qaDashboard } from "@/lib/queries";
import { Badge, Card, Empty, ErrorBox, PageHeader, TableWrap, tableCls, tdCls, thCls } from "@/components/ui";
import { human, type Tone } from "@/components/format";

const KEYS = ["max_two_pushes", "no_rates_quoted", "identified_as_ai", "banned_words_absent"] as const;
const LABEL: Record<(typeof KEYS)[number], string> = { max_two_pushes: "Max two pushes", no_rates_quoted: "No rates quoted", identified_as_ai: "Identified as AI", banned_words_absent: "Banned words absent" };
const tone = (r: number | null): Tone => (r == null ? "neutral" : r >= 98 ? "good" : r >= 90 ? "warn" : "bad");

export default async function QaPage() {
  const s = await getSession(); if (!s) redirect("/login");
  if (!can(s.role, "qa_view")) return <ErrorBox>Your role cannot view the QA dashboard.</ErrorBox>;
  let d: Awaited<ReturnType<typeof qaDashboard>>;
  try { d = await qaDashboard(s); } catch { return <ErrorBox>Could not load QA data.</ErrorBox>; }
  return (
    <>
      <PageHeader title="QA" sub={`Pass rate per guardrail by script and agent version. ${d.totalGraded} graded calls (seeded calls excluded).`} />
      {d.groups.length === 0 ? <Empty>No graded calls yet. Results appear after calls finish.</Empty> : (
        <TableWrap>
          <table className={tableCls}>
            <thead><tr><th scope="col" className={thCls}>Script</th><th scope="col" className={thCls}>Agent version</th><th scope="col" className={thCls}>Calls</th>{KEYS.map((k) => <th key={k} scope="col" className={thCls}>{LABEL[k]}</th>)}</tr></thead>
            <tbody>{d.groups.map((g) => (
              <tr key={`${g.variant}${g.agentVersionId}`}><td className={tdCls}>{g.variant}</td><td className={tdCls}>{g.agentVersion}</td><td className={`${tdCls} tabular-nums`}>{g.total}</td>
                {KEYS.map((k) => <td key={k} className={tdCls}><Badge tone={tone(g.guardrails[k].rate)}>{g.guardrails[k].rate == null ? "—" : `${g.guardrails[k].rate}%`}</Badge> <span className="text-xs text-muted">{g.guardrails[k].fail} fail</span></td>)}</tr>
            ))}</tbody>
          </table>
        </TableWrap>
      )}
      <Card title={`Failing calls (${d.failures.length})`} className="mt-4">
        {d.failures.length === 0 ? <Empty>No failing calls.</Empty> : (
          <ul className="divide-y divide-border text-sm">{d.failures.map((f) => (
            <li key={f.callId} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><Link href={f.href} className="font-medium text-link hover:underline">{f.whenPT}</Link><span className="text-xs text-muted">script {f.variant} · {f.agentVersion}</span></div>
              <ul className="mt-1 text-xs">{f.failed.map((x) => <li key={x.check}><Badge tone="bad">{human(x.check)}</Badge> <span className="text-muted">{x.evidence}</span></li>)}</ul>
            </li>
          ))}</ul>
        )}
        <p className="mt-3 text-xs text-muted"><Link href="/calls?qaFail=1" className="text-link hover:underline">See all QA-failed calls in the call list</Link></p>
      </Card>
    </>
  );
}
