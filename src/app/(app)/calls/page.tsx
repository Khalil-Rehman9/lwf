import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { listCalls } from "@/lib/queries";
import { Badge, Empty, ErrorBox, Label, PageHeader, Pager, TableWrap, btnCls, btnPrimary, inputCls, tableCls, tdCls, thCls } from "@/components/ui";
import { OUTCOMES, OUTCOME_LABEL, OUTCOME_TONE, fmtDuration, human } from "@/components/format";
import { parseCallFilters, qs } from "./filters";

export default async function CallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams;
  const { filters, raw } = parseCallFilters(sp);
  const page = Math.max(1, Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1);
  let data: Awaited<ReturnType<typeof listCalls>> | null = null;
  try { data = await listCalls(s, { ...filters, page }); } catch { /* handled below */ }
  const base = `/calls${qs(raw) ? `?${qs(raw)}` : ""}`;
  return (
    <>
      <PageHeader title="Calls" sub={data ? `${data.total.toLocaleString("en-US")} calls. Seeded demo calls are hidden unless you include them.` : undefined}>
        <a className={btnCls} href={`/calls/export${qs(raw) ? `?${qs(raw)}` : ""}`}>Export CSV</a>
      </PageHeader>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3 rounded-panel border border-border bg-card p-3" aria-label="Call filters">
        <Label>Outcome<select name="outcome" defaultValue={raw.outcome ?? ""} className={inputCls}><option value="">All</option>{OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}</select></Label>
        <Label>Script<select name="variant" defaultValue={raw.variant ?? ""} className={inputCls}><option value="">Both</option><option value="A">A</option><option value="B">B</option></select></Label>
        <Label>Source<select name="source" defaultValue={raw.source ?? ""} className={inputCls}><option value="">All</option>{["campaign", "call_now", "call_me", "seed"].map((o) => <option key={o} value={o}>{human(o)}</option>)}</select></Label>
        <Label>Mode<select name="mode" defaultValue={raw.mode ?? ""} className={inputCls}><option value="">Both</option><option value="test">Test</option><option value="live">Live</option></select></Label>
        <Label>From (PT)<input type="date" name="from" defaultValue={raw.from ?? ""} className={inputCls} /></Label>
        <Label>To (PT)<input type="date" name="to" defaultValue={raw.to ?? ""} className={inputCls} /></Label>
        <label className="flex items-center gap-1.5 pb-1.5 text-sm"><input type="checkbox" name="seeded" value="1" defaultChecked={raw.seeded === "1"} />Include seeded</label>
        <label className="flex items-center gap-1.5 pb-1.5 text-sm"><input type="checkbox" name="qaFail" value="1" defaultChecked={raw.qaFail === "1"} />QA fail only</label>
        <button className={btnPrimary} type="submit">Apply</button>
        {Object.keys(raw).length > 0 && <Link href="/calls" className="pb-1.5 text-sm text-muted hover:underline">Clear</Link>}
      </form>
      {!data ? <ErrorBox>Could not load calls. Refresh the page.</ErrorBox> : data.rows.length === 0 ? <Empty>No calls match these filters.</Empty> : (
        <>
          <TableWrap>
            <table className={tableCls}>
              <thead><tr>{["When (PT)", "Homeowner", "Dialed", "Script", "Length", "Outcome", ""].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((c) => (
                  <tr key={c.id} className="hover:bg-card-muted/60">
                    <td className={`${tdCls} whitespace-nowrap tabular-nums`}>{c.whenPT}</td>
                    <td className={tdCls}>{c.homeowner} {c.seeded && <Badge tone="info">Seeded</Badge>} {c.qaFail && <Badge tone="bad" title="A QA guardrail failed">QA fail</Badge>}</td>
                    <td className={`${tdCls} whitespace-nowrap tabular-nums`}>{c.dialed}</td>
                    <td className={tdCls}>{c.variant}</td>
                    <td className={`${tdCls} tabular-nums`}>{fmtDuration(c.lengthSec)}</td>
                    <td className={tdCls}>{c.outcome ? <Badge tone={OUTCOME_TONE[c.outcome] ?? "neutral"}>{OUTCOME_LABEL[c.outcome] ?? human(c.outcome)}</Badge> : <Badge tone="neutral">{human(c.status)}</Badge>}</td>
                    <td className={`${tdCls} whitespace-nowrap text-right`}><Link className="font-medium text-link hover:underline" href={`/calls/${c.id}`}>{c.hasRecording ? "Play / Open" : "Open"}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager base={base} page={data.page} pageSize={data.pageSize} total={data.total} />
        </>
      )}
    </>
  );
}
