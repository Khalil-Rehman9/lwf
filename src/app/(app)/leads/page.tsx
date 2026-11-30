import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Search, Upload } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { settingsView } from "@/lib/queries";
import { leadDrawerView, leadFilterOptions, leadFiltersFromParams, leadsTable, STATUS_LABEL, type LeadListFilters, type LeadTab } from "@/lib/read-leads";
import { dayLabelPT, moneyShort } from "@/lib/format-pt";
import { openPanelHref, readPanel, withParam } from "@/lib/panel-url";
import { ButtonLink, DataTable, EligibilityBadge, EmptyRow, KeyValues, RowLink, TablePager, Td, Th, Tr, buttonClass } from "@/components/rc";
import { UrlDrawer } from "@/components/rc/drawer";
import { AllCheck, CallMenu, FilterSelect, FlagSwitch, RevealNumber, RowCheck, Selection } from "./_components/controls";
import { UploadModal } from "./_components/upload";
import { LtvBar, PHONE_TYPE, StatusPill, WarningTag, pctNum } from "./_components/shared";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PATH = "/leads";
const PAGE_SIZE = 25;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || "";
const TRI = [{ value: "", label: "Any" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }];
const lastDay = (v: string, now: Date) => { const d = dayLabelPT(v, now); return d === "Today" || d === "Yesterday" ? d.toLowerCase() : d; };
const FILTER_KEYS = ["q", "city", "zip", "phone", "status", "consent", "approved", "suppressed", "dnc"] as const;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const now = new Date();
  const raw: Record<string, string> = {};
  for (const k of FILTER_KEYS) if (one(sp[k])) raw[k] = one(sp[k]);
  const tab: LeadTab = one(sp.tab) === "callable" || one(sp.tab) === "blocked" ? (one(sp.tab) as LeadTab) : "all";
  const f: LeadListFilters = { ...leadFiltersFromParams((k) => (k === "tab" ? tab : raw[k] ?? "")), page: Math.max(1, Number(one(sp.page)) || 1), pageSize: PAGE_SIZE };
  const { panel, id } = readPanel(sp);
  const [data, opts, st, drawer] = await Promise.all([
    leadsTable(s, f, now).catch(() => null), leadFilterOptions(s).catch(() => null), settingsView(s).catch(() => null),
    panel === "lead" && id ? leadDrawerView(s, id, now).catch(() => null) : Promise.resolve(null),
  ]);
  const manage = can(s.role, "leads_manage"); const show = can(s.role, "show_numbers"); const dial = can(s.role, "call_now"); const dncAdd = can(s.role, "dnc_add");
  const mode = st?.effectiveMode ?? "test"; const testNumbers = st?.settings.testNumbers ?? [];
  const dialReason = dial ? undefined : "Your role cannot place calls";
  const filtered = Object.keys(raw).length > 0;
  const bulkCall = can(s.role, "campaign_manage");
  const selectable = manage || dncAdd || bulkCall;
  const leadQuery = new URLSearchParams({ ...raw, ...(tab !== "all" ? { tab } : {}) }).toString();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Leads</h1>
          {data && <p className="mb-0 mt-1 text-sm text-rc-muted"><span className="rc-num">{data.counts.all.toLocaleString("en-US")}</span> {data.counts.all === 1 ? "homeowner" : "homeowners"}{filtered ? (data.counts.all === 1 ? " matches" : " match") : " on file"} · <span className="text-rc-success-text"><span className="rc-num">{data.counts.callable.toLocaleString("en-US")}</span> callable</span> · <span className="rc-num">{data.counts.blocked.toLocaleString("en-US")}</span> blocked · numbers are masked, each reveal is logged</p>}
        </div>
        <div id="leads-bulk-slot" className="flex max-w-full empty:hidden" />
        {manage && <ButtonLink href={openPanelHref(PATH, sp, "upload")} variant="primary" scroll={false} icon={<Upload aria-hidden="true" />}>Upload leads</ButtonLink>}
      </div>

      <nav aria-label="Leads tabs" className="flex gap-1 border-b border-rc-border">
        {(["all", "callable", "blocked"] as const).map((t) => (
          <Link key={t} href={withParam(PATH, sp, "tab", t === "all" ? null : t)} scroll={false} aria-current={tab === t ? "page" : undefined}
            className={`-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 px-2.5 max-md:h-11 max-md:min-w-11 max-md:justify-center text-sm no-underline hover:no-underline ${tab === t ? "border-rc-ink font-semibold text-rc-text" : "border-transparent text-rc-text-2 hover:text-rc-text"}`}>
            {t === "all" ? "All" : t === "callable" ? "Callable" : "Blocked"}{data && <span className="rc-num text-xs font-normal text-rc-muted">{data.counts[t].toLocaleString("en-US")}</span>}
          </Link>
        ))}
      </nav>

      <form method="get" action={PATH} aria-label="Lead filters" className="flex flex-wrap items-center gap-2">
        {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
        <label className="flex h-9 w-full items-center gap-2 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 focus-within:ring-2 focus-within:ring-rc-ink sm:w-[300px]">
          <Search className="size-3.5 shrink-0 text-rc-muted" aria-hidden="true" />
          <input name="q" defaultValue={raw.q ?? ""} placeholder="Name, address or last 4 digits" aria-label="Search leads" className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-rc-faint" />
        </label>
        <FilterSelect name="city" label="City" value={raw.city ?? ""} options={[{ value: "", label: `All ${opts?.cities.length ?? ""}`.trim() }, ...(opts?.cities.map((c) => ({ value: c.value, label: `${c.value} (${c.n})` })) ?? [])]} />
        <FilterSelect name="zip" label="ZIP" value={raw.zip ?? ""} options={[{ value: "", label: `All ${opts?.zips.length ?? ""}`.trim() }, ...(opts?.zips.map((z) => ({ value: z.value, label: `${z.value} (${z.n})` })) ?? [])]} />
        <FilterSelect name="phone" label="Phone" value={raw.phone ?? ""} options={[{ value: "", label: "Any" }, { value: "cell", label: "Cell only" }]} />
        <FilterSelect name="status" label="Status" value={raw.status ?? ""} options={[{ value: "", label: "Any" }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
        <FilterSelect name="consent" label="Consent" value={raw.consent ?? ""} options={TRI} />
        <FilterSelect name="approved" label="Approved" value={raw.approved ?? ""} options={TRI} />
        <FilterSelect name="suppressed" label="Suppressed" value={raw.suppressed ?? ""} options={TRI} />
        <FilterSelect name="dnc" label="DNC" value={raw.dnc ?? ""} options={TRI} />
        <button type="submit" className={buttonClass("secondary", "md", "sr-only focus:not-sr-only")}>Apply filters</button>
        {filtered && <Link href={tab === "all" ? PATH : `${PATH}?tab=${tab}`} className="text-[13px] text-rc-text-2 underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">Clear filters</Link>}
      </form>

      {!data ? (
        <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load leads. Refresh the page.</div>
      ) : (
        <Selection canSuppress={manage} canDnc={dncAdd} bulkCall={bulkCall ? { pageIds: data.rows.map((r) => r.id), total: data.total, callable: data.counts.callable, query: leadQuery, systemLines: st?.settings.maxConcurrent ?? 3 } : null}>
          <DataTable label="Leads" footer={<TablePager page={data.page} pageSize={PAGE_SIZE} total={data.total} hrefFor={(p) => withParam(PATH, sp, "page", String(p))} />}>
            <thead><tr>
              {selectable && <Th className="w-8 !pr-0"><AllCheck ids={data.rows.map((r) => r.id)} /></Th>}
              <Th>Homeowner</Th><Th>Phone</Th><Th align="right">Value</Th><Th>Status</Th><Th>Eligibility · flags</Th><Th><span className="sr-only">Call</span></Th>
            </tr></thead>
            <tbody>
              {data.rows.length === 0 && <EmptyRow cols={selectable ? 7 : 6}>{filtered || tab !== "all" ? <>No leads match. <Link href={PATH} className="underline">Clear filters</Link></> : <>No leads yet.{manage ? " Upload a file to add some." : ""}</>}</EmptyRow>}
              {data.rows.map((r) => {
                const href = openPanelHref(PATH, sp, "lead", r.id);
                const meta = [r.address, `${r.city} ${r.zip}`.trim(), [r.propertyType, r.yearBuilt].filter(Boolean).join(" · ")].filter(Boolean).join(" · ");
                return (
                  <Tr key={r.id} href={href} selected={panel === "lead" && id === r.id}>
                    {selectable && <Td className="w-8 !pr-0"><RowCheck id={r.id} name={r.ownerNames} /></Td>}
                    <Td className="min-w-[140px] max-w-[160px]">
                      <RowLink href={href}><span className="block truncate font-medium">{r.ownerNames}</span></RowLink>
                      <span className="block truncate text-xs text-rc-muted" title={meta}>{meta}</span>
                    </Td>
                    <Td className="whitespace-nowrap"><RevealNumber leadId={r.id} masked={r.phone} allowed={show} /><span className="block text-xs text-rc-muted">{PHONE_TYPE[r.phoneType]}</span></Td>
                    <Td align="right" className="min-w-[120px] max-w-[150px]">
                      <span className="rc-num block text-[13px] font-medium">{moneyShort(r.avm)}</span>
                      <span className="rc-num block text-[11px] leading-tight text-rc-muted">{r.equity != null ? `${moneyShort(r.equity)} equity` : "no equity data"} · {pctNum(r.ltv)} LTV{r.firstRate != null ? ` · ${pctNum(r.firstRate, 3)}` : ""}</span>
                      <LtvBar ltv={r.ltv} className="ml-auto mt-1 w-[84px]" />
                      {r.warnings.length > 0 && <span className="mt-1 block"><WarningTag warnings={r.warnings} /></span>}
                    </Td>
                    <Td className="whitespace-nowrap"><StatusPill status={r.status} /><span className="rc-num mt-1 block text-[11px] text-rc-muted">try {Math.min(r.attempts, r.maxAttempts)}/{r.maxAttempts} · {r.lastCalledAt ? lastDay(r.lastCalledAt, now) : "—"}</span></Td>
                    <Td className="min-w-[200px]">
                      <span className="flex flex-col items-start gap-1.5">
                        <EligibilityBadge kind={r.eligibility.kind} title={r.eligibility.title} />
                        <span className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1.5 max-md:gap-y-2">
                          <FlagSwitch leadId={r.id} flag="suppressed" on={r.suppressed} canEdit={manage} />
                          <FlagSwitch leadId={r.id} flag="consent" on={r.consent} canEdit={manage} />
                          <FlagSwitch leadId={r.id} flag="approved" on={r.approved} canEdit={manage} />
                          <FlagSwitch leadId={r.id} flag="dnc" on={r.dnc} canEdit={dncAdd} />
                        </span>
                      </span>
                    </Td>
                    <Td align="right" className="sticky right-0 bg-rc-surface group-hover:bg-rc-row-hover"><CallMenu leadId={r.id} mode={mode} testNumbers={testNumbers} disabledReason={dialReason} /></Td>
                  </Tr>
                );
              })}
            </tbody>
          </DataTable>
        </Selection>
      )}

      <UrlDrawer panel="lead" title={drawer?.ownerNames ?? "Lead"} eyebrow={undefined}
        footer={drawer ? <div className="flex w-full gap-2"><CallMenu leadId={drawer.id} mode={mode} testNumbers={testNumbers} disabledReason={dialReason} variant="primary" size="md" label="Call…" full up align="left" /><ButtonLink href={`/leads/${drawer.id}`} className="flex-1" iconRight={<ChevronRight aria-hidden="true" />}>Open full lead</ButtonLink></div> : undefined}>
        {!drawer ? <p className="text-sm text-rc-muted">This lead could not be loaded.</p> : (
          <div className="flex flex-col gap-3.5">
            <p className="-mt-2 m-0 text-[13px] text-rc-muted">{drawer.city} · {drawer.zip}</p>
            <span className="flex flex-wrap gap-1.5"><StatusPill status={drawer.status} /><EligibilityBadge kind={drawer.eligibility.kind} title={drawer.eligibility.title} /></span>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[10px] bg-rc-subtle px-3.5 py-3"><div className="rc-label">Value (AVM)</div><div className="rc-num mt-1 text-[26px] font-medium">{moneyShort(drawer.avm)}</div></div>
              <div className="rounded-[10px] bg-rc-subtle px-3.5 py-3"><div className="rc-label">Tries · last</div><div className="rc-num mt-1 text-[26px] font-medium">{Math.min(drawer.attempts, drawer.maxAttempts)}/{drawer.maxAttempts}</div><div className="text-xs text-rc-muted">{drawer.lastCalledAt ? dayLabelPT(drawer.lastCalledAt, now) : "Not called yet"}</div></div>
            </div>
            <div className="rounded-[10px] bg-rc-subtle px-3.5 py-3"><div className="rc-label">Equity · LTV · rate</div><div className="rc-num mt-1 text-[13px]">{moneyShort(drawer.equity)} equity · {pctNum(drawer.ltv)} LTV · {pctNum(drawer.firstRate, 3)}</div></div>
            {drawer.warnings.length > 0 && <WarningTag warnings={drawer.warnings} />}
            <KeyValues items={[
              ["Property", drawer.address || null], ["Type", [drawer.propertyType, drawer.yearBuilt].filter(Boolean).join(" · ") || null],
              ["Phone", <span key="p" className="rc-num">{drawer.phone} · {PHONE_TYPE[drawer.phoneType]}</span>], ["Lender", drawer.lender],
              ["Can Reconnect call?", drawer.eligibility.title],
            ]} />
          </div>
        )}
      </UrlDrawer>
      {manage && <UploadModal />}
    </div>
  );
}
