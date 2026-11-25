import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Ban, CalendarCheck, ChevronLeft, CircleDot, MessageSquare, Phone, ShieldBan, Upload } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { settingsView } from "@/lib/queries";
import { leadDetailView, type TimelineKind } from "@/lib/read-leads";
import { moneyShort, plural, stampPT } from "@/lib/format-pt";
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "@/lib/time";
import { EligibilityBadge, Section } from "@/components/rc";
import { ActButton, ActForm } from "@/components/rc/action";
import { dncLeadAction, notesAction } from "@/app/actions/leads";
import { CallMenu, FlagSwitch, RevealNumber } from "../_components/controls";
import { LtvBar, PHONE_TYPE, StatusPill, WarningIcon, WarningTag, pctNum } from "../_components/shared";

export const dynamic = "force-dynamic";
const ICON: Record<TimelineKind, typeof Phone> = { call: Phone, text: MessageSquare, booking: CalendarCheck, campaign: CircleDot, import: Upload, dnc: ShieldBan };
const TONE_BG: Record<string, string> = { success: "bg-rc-success-tint text-rc-success-text", warning: "bg-rc-warning-tint text-rc-warning-strong", danger: "bg-rc-danger-tint text-rc-danger-text", neutral: "bg-rc-subtle text-rc-text-2" };
const money = (n: number | null) => (n == null ? null : `$${Math.round(n).toLocaleString("en-US")}`);

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const { id } = await params; const now = new Date();
  let l: Awaited<ReturnType<typeof leadDetailView>>;
  try { l = await leadDetailView(s, id, now); } catch { return <div role="alert" className="rounded-rc-card bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load this lead. Refresh the page.</div>; }
  if (!l) notFound();
  const st = await settingsView(s).catch(() => null);
  const manage = can(s.role, "leads_manage"); const dncAdd = can(s.role, "dnc_add");
  const flagRows = [
    { flag: "consent" as const, label: "Consent on file", hint: l.consent ? `${l.consentSource ? `Source: ${l.consentSource}` : "Recorded"}${l.consentAt ? ` · ${formatInTimeZone(new Date(l.consentAt), PT, "MMM d yyyy")}` : ""}` : "Needed before any LIVE call", edit: manage },
    { flag: "approved" as const, label: "Approved for calling", hint: l.approved ? "Checked by the team" : "Not checked yet", edit: manage },
    { flag: "suppressed" as const, label: "Suppressed", hint: "Skip this lead in campaigns", edit: manage },
    { flag: "dnc" as const, label: "Do not call", hint: l.dnc ? "Never call or text this number · an admin removes it on the Do not call page" : "Never call or text this number", edit: dncAdd },
  ];

  return (
    <div className="mx-auto flex max-w-[1000px] flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Link href="/leads" className="inline-flex items-center gap-1 self-start text-[13px] text-rc-muted no-underline hover:text-rc-text"><ChevronLeft className="size-3.5" aria-hidden="true" />Leads</Link>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">{l.ownerNames}</h1>
          <StatusPill status={l.status} /><EligibilityBadge kind={l.eligibility.kind} title={l.eligibility.title} /><WarningIcon warnings={l.warnings} />
        </div>
        <p className="rc-num m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-rc-muted">
          <span>{[l.address, l.city].filter(Boolean).join(", ")}, {l.state} {l.zip}</span>
          <span className="inline-flex items-center gap-1.5"><RevealNumber leadId={l.id} masked={l.phone} allowed={can(s.role, "show_numbers")} /> · {PHONE_TYPE[l.phoneType]}</span>
          <span>Source: {l.sourceFile ?? "added by hand"}</span>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <CallMenu leadId={l.id} mode={st?.effectiveMode ?? "test"} testNumbers={st?.settings.testNumbers ?? []} disabledReason={can(s.role, "call_now") ? undefined : "Your role cannot place calls"} variant="primary" label="Call…" align="left" />
          {dncAdd && !l.dnc && <ActButton action={dncLeadAction} fields={{ leadId: l.id }} variant="danger" icon={<Ban aria-hidden="true" />} confirm={`Add ${l.ownerNames} to Do not call? Reconnect will never call or text this number again.`}>Add to DNC</ActButton>}
        </div>
      </div>

      <section aria-label="Value" className="grid overflow-hidden rounded-rc-card border border-rc-border sm:grid-cols-3">
        <div className="px-4 py-3.5"><div className="rc-label">AVM</div><div className="rc-num mt-1.5 text-[28px] font-medium">{moneyShort(l.avm)}</div></div>
        <div className="border-t border-rc-border px-4 py-3.5 sm:border-l sm:border-t-0"><div className="rc-label">Equity</div><div className={`rc-num mt-1.5 text-[28px] font-medium ${l.equity != null && l.equity < 0 ? "text-rc-danger-text" : ""}`}>{moneyShort(l.equity)}</div>{l.equityShare != null && <div className="rc-num text-xs text-rc-muted">{l.equityShare}% of value</div>}</div>
        <div className="border-t border-rc-border px-4 py-3.5 sm:border-l sm:border-t-0"><div className="rc-label">LTV</div><div className={`rc-num mt-1.5 text-[28px] font-medium ${l.ltv != null && l.ltv > 80 ? "text-rc-danger-text" : ""}`}>{pctNum(l.ltv)}</div><LtvBar ltv={l.ltv} className="mt-2" /></div>
      </section>

      <Section title="Property & loan" aside={l.warnings.length > 0 ? <WarningTag warnings={l.warnings} compact /> : undefined} padded={false}>
        <dl className="m-0 divide-y divide-rc-border-soft text-[13px]">
          {([
            ["Type", [l.propertyType, l.yearBuilt ? `built ${l.yearBuilt}` : null].filter(Boolean).join(" · ") || null],
            ["Total debt", money(l.totalDebt)], ["1st rate", l.firstRate != null ? pctNum(l.firstRate, 3) : null], ["Lender", l.lender],
            ["Do Not Mail", l.doNotMail ? "Yes (title-company flag)" : "No"], ["Mobile from a call", l.mobileCaptured], ["Other numbers", l.altPhones.length ? l.altPhones.join(", ") : null],
          ] as [string, string | null][]).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 px-4 py-2.5"><dt className="text-rc-text-2">{k}</dt><dd className={`m-0 text-right ${/debt|rate|numbers|Mobile/.test(k) ? "rc-num" : ""}`}>{v ?? "—"}</dd></div>
          ))}
          {l.warnings.length > 0 && <div className="flex flex-wrap items-center gap-1.5 bg-rc-warning-tint/40 px-4 py-2.5"><span className="text-rc-warning-strong">Data warnings:</span>{l.warnings.map((w) => <span key={w} className="rounded-[5px] bg-rc-warning-tint px-1.5 text-[11px] font-medium leading-[18px] text-rc-warning-strong">{w}</span>)}</div>}
        </dl>
      </Section>

      <Section title="Can Reconnect call?" aside={<span className="text-xs text-rc-muted">{l.eligibility.title}</span>} padded={false}>
        <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">
          {flagRows.map((r) => (
            <li key={r.flag} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1"><span className="block text-sm">{r.label}</span><span className="block text-xs text-rc-muted">{r.hint}</span></span>
              <FlagSwitch leadId={l.id} flag={r.flag} on={r.flag === "dnc" ? l.dnc : l[r.flag]} canEdit={r.edit} label={r.label} hideLabel size="md" />
            </li>
          ))}
        </ul>
      </Section>

      <Section title="History" aside={<span className="rc-num text-xs text-rc-muted">{plural(l.counts.calls, "call")} · {plural(l.counts.texts, "text")} · {plural(l.counts.bookings, "booking")}</span>} padded={false}>
        <ol className="m-0 list-none divide-y divide-rc-border-soft p-0">
          {l.timeline.map((t) => {
            const Icon = ICON[t.kind];
            const body = (
              <>
                <span className={`flex size-8 shrink-0 items-center justify-center rounded-[8px] ${TONE_BG[t.tone ?? "neutral"]}`}><Icon className="size-4" aria-hidden="true" strokeWidth={1.5} /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{t.title}</span><span className="block text-[13px] text-rc-muted">{t.sub}</span></span>
                <time dateTime={t.at} className="rc-num shrink-0 text-right text-xs text-rc-muted">{stampPT(t.at).replace(/ PT$/, "").replace(",", "")}</time>
              </>
            );
            return <li key={t.key}>{t.href ? <Link href={t.href} className="flex items-start gap-3 px-4 py-3 text-rc-text no-underline hover:bg-rc-row-hover hover:text-rc-text hover:no-underline">{body}</Link> : <div className="flex items-start gap-3 px-4 py-3">{body}</div>}</li>;
          })}
        </ol>
        <p className="m-0 border-t border-rc-border-soft px-4 py-2 text-xs text-rc-muted">Times are Pacific (PT).</p>
      </Section>

      <Section title="Notes">
        {l.notes && <p className="m-0 mb-3 whitespace-pre-wrap rounded-[8px] bg-rc-subtle px-3 py-2.5 text-[13px]">{l.notes}</p>}
        {manage ? (
          <ActForm action={notesAction} fields={{ leadId: l.id }} submit="Save" variant="secondary" className="flex flex-col gap-2">
            <textarea name="notes" defaultValue={l.notes} rows={3} maxLength={2000} aria-label="Notes for Tal or the team" placeholder="Add a note for Tal or the team"
              className="w-full rounded-rc-control border border-rc-border bg-rc-surface px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-rc-ink" />
            <span className="text-xs text-rc-muted">One shared note per lead. Saving replaces it.</span>
          </ActForm>
        ) : !l.notes && <p className="m-0 text-[13px] text-rc-muted">No notes.</p>}
      </Section>
    </div>
  );
}
