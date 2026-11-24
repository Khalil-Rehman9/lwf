import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getLeadDetail, settingsView } from "@/lib/queries";
import { ActionForm } from "@/components/action-form";
import { LeadFlags, ShowNumber, CallNow } from "@/components/lead-tools";
import { notesAction } from "@/app/actions/leads";
import { Badge, Card, Empty, ErrorBox, PageHeader, inputCls } from "@/components/ui";
import { OUTCOME_LABEL, OUTCOME_TONE, human, money, pctText } from "@/components/format";
import { fmtPT } from "@/lib/time";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";

const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (<div className="flex justify-between gap-3 py-1 text-sm"><dt className="text-muted">{k}</dt><dd className="text-right">{v ?? "—"}</dd></div>);

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const { id } = await params;
  let l: Awaited<ReturnType<typeof getLeadDetail>>; let st: Awaited<ReturnType<typeof settingsView>>;
  try { [l, st] = await Promise.all([getLeadDetail(s, id), settingsView(s)]); } catch { return <ErrorBox>Could not load this lead.</ErrorBox>; }
  if (!l) notFound();
  const manage = can(s.role, "leads_manage");
  const [onDnc] = await db.select({ id: schema.dnc.id }).from(schema.dnc).where(eq(schema.dnc.leadId, id)).limit(1);
  return (
    <>
      <PageHeader title={l.ownerNames} sub={<><Link href="/leads" className="text-link hover:underline">All leads</Link> · {l.address}, {l.city} {l.zip}</>}>
        <Badge>{human(l.status)}</Badge>
        <CallNow leadId={l.id} mode={st.effectiveMode} testNumbers={st.settings.testNumbers} disabledReason={can(s.role, "call_now") ? undefined : "Your role cannot place calls"} />
      </PageHeader>
      <div className="mb-4 rounded-panel border border-border bg-card p-3"><LeadFlags leadId={l.id} suppressed={l.suppressed} consent={l.consent} approved={l.approved} dnc={!!onDnc} canManage={manage} canDnc={can(s.role, "dnc_add")} /></div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Calls">
            {l.calls.length === 0 ? <Empty>No calls yet.</Empty> : <ul className="divide-y divide-border text-sm">{l.calls.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2"><Link className="text-link hover:underline" href={`/calls/${c.id}`}>{c.whenPT}</Link><span className="flex items-center gap-2 text-xs text-muted">script {c.variant} · {human(c.source)}{c.outcome ? <Badge tone={OUTCOME_TONE[c.outcome] ?? "neutral"}>{OUTCOME_LABEL[c.outcome] ?? c.outcome}</Badge> : <Badge>{human(c.status)}</Badge>}</span></li>
            ))}</ul>}
          </Card>
          <Card title="Texts">
            {l.texts.length === 0 ? <Empty>No texts.</Empty> : <ul className="divide-y divide-border text-sm">{l.texts.map((x) => <li key={x.id} className="py-2"><div className="flex justify-between text-xs text-muted"><span>{x.direction === "out" ? "To" : "From"} {x.to}</span><Badge>{human(x.status)}</Badge></div><p className="mt-1">{x.body}</p></li>)}</ul>}
          </Card>
          <Card title="Bookings">
            {l.bookings.length === 0 ? <Empty>No bookings.</Empty> : <ul className="divide-y divide-border text-sm">{l.bookings.map((b) => <li key={b.id} className="flex justify-between py-2"><span>{b.startAtPT}{b.notes && <span className="text-muted"> · {b.notes}</span>}</span><Badge tone="good">{human(b.status)}</Badge></li>)}</ul>}
          </Card>
          <Card title="Notes">
            {manage ? (
              <ActionForm action={notesAction} submit="Save notes" className="flex flex-col items-start gap-2">
                <input type="hidden" name="leadId" value={l.id} />
                <textarea name="notes" defaultValue={l.notes ?? ""} rows={4} maxLength={2000} aria-label="Notes" className={`${inputCls} w-full`} />
              </ActionForm>
            ) : <p className="whitespace-pre-wrap text-sm">{l.notes || <span className="text-muted">No notes.</span>}</p>}
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card title="Contact">
            <dl>
              <KV k="Phone" v={<ShowNumber leadId={l.id} masked={l.phone} allowed={can(s.role, "show_numbers")} />} /><KV k="Phone type" v={human(l.phoneType)} />
              <KV k="Mobile captured" v={l.mobileCaptured} /><KV k="Other numbers" v={l.altPhones.length ? l.altPhones.join(", ") : null} />
            </dl>
          </Card>
          <Card title="Property and loan">
            <dl>
              <KV k="AVM" v={money(l.avm)} /><KV k="Equity" v={money(l.equity)} /><KV k="Total debt" v={money(l.totalDebt)} /><KV k="LTV" v={pctText(l.ltv)} />
              <KV k="1st rate" v={l.firstRate != null ? `${l.firstRate}%` : null} /><KV k="Lender" v={l.lender} /><KV k="Type" v={l.propertyType} /><KV k="Year built" v={l.yearBuilt} /><KV k="Do not mail" v={l.doNotMail ? "Yes" : "No"} />
            </dl>
            {l.dataWarnings.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{l.dataWarnings.map((w) => <Badge key={w} tone="warn">{human(w)}</Badge>)}</div>}
          </Card>
          <Card title="Outreach">
            <dl>
              <KV k="Attempts" v={l.attempts} /><KV k="Last called" v={l.lastCalledAt ? fmtPT(l.lastCalledAt) : null} /><KV k="Next call" v={l.nextCallAt ? fmtPT(l.nextCallAt) : null} />
              <KV k="Consent source" v={l.consentSource} /><KV k="Consent at" v={l.consentAt ? fmtPT(l.consentAt) : null} /><KV k="Source file" v={l.sourceFile} />
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
