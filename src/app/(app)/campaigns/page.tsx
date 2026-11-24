import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { guard } from "@/lib/actions-core";
import { listCampaigns } from "@/lib/campaigns";
import { CampaignForm } from "@/components/campaign-form";
import { ActionButton } from "@/components/action-form";
import { campaignStatusAction } from "@/app/actions/campaigns";
import { Badge, Card, Empty, ErrorBox, PageHeader, TableWrap, tableCls, tdCls, thCls } from "@/components/ui";
import { human, skipText, type Tone } from "@/components/format";
import { fmtPT } from "@/lib/time";

const TONE: Record<string, Tone> = { running: "good", paused: "warn", paused_dialer_off: "warn", draft: "neutral", completed: "info", stopped: "bad" };
export default async function CampaignsPage() {
  const s = await getSession(); if (!s) redirect("/login");
  let rows: Awaited<ReturnType<typeof listCampaigns>> | null = null;
  try { guard(s, "view"); rows = (await listCampaigns()).reverse(); } catch { /* error box */ }
  const manage = can(s.role, "campaign_manage");
  return (
    <>
      <PageHeader title="Campaigns" sub="Status mirrors the real dispatcher. When the dialer is off, running campaigns show as paused." />
      {manage ? <Card title="New campaign" className="mb-5"><CampaignForm /></Card> : <p className="mb-4 text-sm text-muted">Your role can view campaigns but not change them.</p>}
      {!rows ? <ErrorBox>Could not load campaigns.</ErrorBox> : rows.length === 0 ? <Empty>No campaigns yet.{manage ? " Create the first one above." : ""}</Empty> : (
        <TableWrap>
          <table className={tableCls}>
            <thead><tr>{["Campaign", "Status", "Leads", "To go", "Calls", "Answered", "Booked", "Skipped", "Created (PT)", manage ? "Actions" : ""].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((c) => {
                const st = c.stats;
                return (
                  <tr key={c.id}>
                    <td className={tdCls}><div className="font-medium">{c.name}</div><div className="text-xs text-muted">{c.zips.length ? `ZIP ${c.zips.join(", ")}` : "All ZIPs"} · {c.cities.length ? c.cities.join(", ") : "all cities"} · script {c.variantMode === "AB_alternate" ? "A/B" : c.variantMode} · {c.maxAttemptsPerLead} tries{c.cellOnly ? " · cell only" : ""}</div></td>
                    <td className={tdCls}><Badge tone={TONE[c.displayStatus] ?? "neutral"}>{c.displayStatus === "paused_dialer_off" ? "Paused — dialer off" : human(c.displayStatus)}</Badge></td>
                    <td className={`${tdCls} tabular-nums`}>{st?.leads ?? 0}</td><td className={`${tdCls} tabular-nums`}>{st?.toGo ?? 0}</td><td className={`${tdCls} tabular-nums`}>{st?.calls ?? 0}</td>
                    <td className={`${tdCls} tabular-nums`}>{st?.answered ?? 0}</td><td className={`${tdCls} tabular-nums`}>{st?.booked ?? 0}</td>
                    <td className={tdCls}>{st && st.skippedTotal > 0 ? <details><summary className="cursor-pointer tabular-nums">{st.skippedTotal}</summary><ul className="mt-1 text-xs text-muted">{Object.entries(st.skipped).map(([k, v]) => <li key={k}>{skipText(k)}: {v}</li>)}</ul></details> : 0}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{fmtPT(c.createdAt)}</td>
                    <td className={tdCls}>{manage && (
                      <div className="flex flex-wrap gap-1.5">
                        {c.status === "running" && <ActionButton action={campaignStatusAction} fields={{ id: c.id, op: "pause" }} label="Pause" />}
                        {(c.status === "paused" || c.status === "draft") && <ActionButton action={campaignStatusAction} fields={{ id: c.id, op: "resume" }} label={c.status === "draft" ? "Start" : "Resume"} variant="primary" />}
                        {["running", "paused", "draft"].includes(c.status) && <ActionButton action={campaignStatusAction} fields={{ id: c.id, op: "stop" }} label="Stop" variant="danger" confirm="Stop this campaign? Pending leads are skipped and it cannot be restarted." />}
                        <ActionButton action={campaignStatusAction} fields={{ id: c.id, op: "duplicate" }} label="Duplicate" />
                      </div>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}
