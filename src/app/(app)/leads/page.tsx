import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listLeads, settingsView, type LeadFilters } from "@/lib/queries";
import { LeadFlags, ShowNumber, CallNow } from "@/components/lead-tools";
import { LeadUpload } from "@/components/lead-upload";
import { Badge, Empty, ErrorBox, Label, PageHeader, Pager, TableWrap, btnPrimary, inputCls, tableCls, tdCls, thCls } from "@/components/ui";
import { human, money, pctText } from "@/components/format";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || "";
const tri = (v: string) => (v === "yes" ? true : v === "no" ? false : undefined);
const STATUSES = ["new", "in_progress", "booked", "callback", "declined", "removed", "exhausted"];

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams;
  const raw: Record<string, string> = {};
  for (const k of ["q", "zip", "city", "status", "cellOnly", "suppressed", "consent", "approved", "dnc"]) if (one(sp[k])) raw[k] = one(sp[k]);
  const f: LeadFilters = {
    search: raw.q, zip: raw.zip, city: raw.city, status: raw.status, cellOnly: raw.cellOnly === "1" ? true : undefined,
    suppressed: tri(raw.suppressed ?? ""), consent: tri(raw.consent ?? ""), approved: tri(raw.approved ?? ""), dnc: tri(raw.dnc ?? ""), page: Math.max(1, Number(one(sp.page)) || 1),
  };
  const manage = can(s.role, "leads_manage"); const show = can(s.role, "show_numbers"); const dial = can(s.role, "call_now");
  let data: Awaited<ReturnType<typeof listLeads>> | null = null; let st: Awaited<ReturnType<typeof settingsView>> | null = null;
  try { [data, st] = await Promise.all([listLeads(s, f), settingsView(s)]); } catch { /* error box below */ }
  const base = `/leads${new URLSearchParams(raw).toString() ? `?${new URLSearchParams(raw)}` : ""}`;
  const Tri = ({ name, label }: { name: string; label: string }) => (
    <Label>{label}<select name={name} defaultValue={raw[name] ?? ""} className={inputCls}><option value="">Any</option><option value="yes">Yes</option><option value="no">No</option></select></Label>
  );
  return (
    <>
      <PageHeader title="Leads" sub={data ? `${data.total.toLocaleString("en-US")} leads. Phone numbers are masked; Show reveals one number and is logged.` : undefined} />
      {manage && <div className="mb-4"><LeadUpload /></div>}
      <form method="get" aria-label="Lead filters" className="mb-4 flex flex-wrap items-end gap-3 rounded-panel border border-border bg-card p-3">
        <Label>Search<input name="q" defaultValue={raw.q ?? ""} placeholder="Name, address, last 4 digits" className={`${inputCls} w-52`} /></Label>
        <Label>ZIP<input name="zip" defaultValue={raw.zip ?? ""} inputMode="numeric" maxLength={5} className={`${inputCls} w-20`} /></Label>
        <Label>City<input name="city" defaultValue={raw.city ?? ""} className={`${inputCls} w-36`} /></Label>
        <Label>Status<select name="status" defaultValue={raw.status ?? ""} className={inputCls}><option value="">Any</option>{STATUSES.map((x) => <option key={x} value={x}>{human(x)}</option>)}</select></Label>
        <Tri name="suppressed" label="Suppressed" /><Tri name="consent" label="Consent" /><Tri name="approved" label="Approved" /><Tri name="dnc" label="DNC" />
        <label className="flex items-center gap-1.5 pb-1.5 text-sm"><input type="checkbox" name="cellOnly" value="1" defaultChecked={raw.cellOnly === "1"} />Cell only</label>
        <button className={btnPrimary} type="submit">Apply</button>
        {Object.keys(raw).length > 0 && <Link href="/leads" className="pb-1.5 text-sm text-muted hover:underline">Clear</Link>}
      </form>
      {!data || !st ? <ErrorBox>Could not load leads. Refresh the page.</ErrorBox> : data.rows.length === 0 ? <Empty>No leads match.{manage ? " Upload a file above to add some." : ""}</Empty> : (
        <>
          <TableWrap>
            <table className={tableCls}>
              <thead><tr>{["Homeowner", "Property", "Phone", "AVM", "Equity", "LTV", "Status", "Flags", ""].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((l) => (
                  <tr key={l.id} className="hover:bg-card-muted/60">
                    <td className={tdCls}><Link className="font-medium hover:underline" href={`/leads/${l.id}`}>{l.ownerNames}</Link>{l.warnings.length > 0 && <div><Badge tone="warn" title={l.warnings.join(", ")}>{l.warnings.length} warning{l.warnings.length > 1 ? "s" : ""}</Badge></div>}</td>
                    <td className={tdCls}><div>{l.address}</div><div className="text-xs text-muted">{l.city} {l.zip}</div></td>
                    <td className={tdCls}><ShowNumber leadId={l.id} masked={l.phone} allowed={show} /><div className="text-xs text-muted">{human(l.phoneType)}</div></td>
                    <td className={`${tdCls} tabular-nums`}>{money(l.avm)}</td><td className={`${tdCls} tabular-nums`}>{money(l.equity)}</td>
                    <td className={`${tdCls} tabular-nums ${l.ltv != null && l.ltv > 100 ? "text-err-fg" : ""}`}>{pctText(l.ltv)}</td>
                    <td className={tdCls}>{human(l.status)}<div className="text-xs text-muted">{l.attempts} attempt{l.attempts === 1 ? "" : "s"}</div></td>
                    <td className={tdCls}><LeadFlags leadId={l.id} suppressed={l.suppressed} consent={l.consent} approved={l.approved} dnc={l.dnc} canManage={manage} canDnc={can(s.role, "dnc_add")} /></td>
                    <td className={`${tdCls} text-right`}><CallNow leadId={l.id} mode={st.effectiveMode} testNumbers={st.settings.testNumbers} disabledReason={dial ? undefined : "Your role cannot place calls"} /></td>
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
