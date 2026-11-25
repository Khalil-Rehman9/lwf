import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Download, Plus, Search } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { dncView, DNC_REASONS, DNC_REASON_LABEL, isDncReason, type DncReasonKey } from "@/lib/read-dnc";
import { fmtPT } from "@/lib/time";
import { DataTable, EmptyRow, Pill, Td, Th, Tr, buttonClass, type ToneName } from "@/components/rc";
import { ActForm } from "@/components/rc/action";
import { ConfirmModal } from "@/components/admin/confirm-modal";
import { addDncAction, removeDncAction } from "@/app/actions/dnc";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const REASON_TONE: Record<DncReasonKey, ToneName> = { agent_request: "danger", sms_stop: "danger", manual: "neutral", import: "neutral" };
const when = (iso: string) => fmtPT(iso, "MMM d · h:mm a");

/** Context sentence for the remove modal. */
function why(r: { reason: DncReasonKey; homeowner: string | null; addedBy: { name: string }; at: string }) {
  const who = r.homeowner ?? "The homeowner"; const day = fmtPT(r.at, "MMM d");
  if (r.reason === "agent_request") return `${who} asked Reconnect not to call again on ${day}.`;
  if (r.reason === "sms_stop") return `${who} texted STOP on ${day}.`;
  if (r.reason === "import") return `This number came in on a list import on ${day}.`;
  return `${r.addedBy.name} added this number by hand on ${day}.`;
}

export default async function DncPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const q = one(sp.q); const reason = isDncReason(one(sp.reason)) ? one(sp.reason) as DncReasonKey : undefined;
  const v = await dncView(s, { q, reason }).catch(() => null);
  const add = can(s.role, "dnc_add"); const del = can(s.role, "dnc_delete");
  const qs = new URLSearchParams({ ...(q ? { q } : {}), ...(reason ? { reason } : {}) }).toString();
  const filtered = !!(q || reason);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Do not call</h1>
          <p className="mb-0 mt-1 text-sm text-rc-muted">Reconnect never calls or texts these numbers · checked before every dial</p>
        </div>
        <a href={`/dnc/export${qs ? `?${qs}` : ""}`} className={buttonClass("secondary", "md")}><Download aria-hidden="true" />Export CSV</a>
        {add && (
          <details className="group relative">
            <summary className={buttonClass("primary", "md", "list-none [&::-webkit-details-marker]:hidden")}><Plus aria-hidden="true" />Add number</summary>
            <div className="fixed inset-x-4 z-30 mt-1.5 rounded-rc-card sm:absolute sm:inset-x-auto sm:right-0 sm:w-[320px] border border-rc-border bg-rc-surface p-3.5 shadow-rc-pop">
              <ActForm action={addDncAction} submit="Add to Do not call">
                <label className="flex flex-col gap-1.5 text-[13px] font-medium">Phone number
                  <input name="phone" required inputMode="tel" autoComplete="off" placeholder="(555) 555-0100" className="h-9 rounded-rc-control border border-rc-border px-2.5 font-mono text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink" />
                </label>
                <p className="m-0 text-xs text-rc-muted">Matching leads are suppressed and dropped from running campaigns.</p>
              </ActForm>
            </div>
          </details>
        )}
      </div>

      <form method="get" action="/dnc" role="search" className="flex flex-wrap items-center gap-2">
        <label className="flex h-9 w-full items-center gap-2 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 focus-within:ring-2 focus-within:ring-rc-ink sm:w-[320px]">
          <Search className="size-3.5 shrink-0 text-rc-muted" aria-hidden="true" />
          <input name="q" defaultValue={q ?? ""} placeholder="Number or name" aria-label="Search Do not call" className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-rc-faint" />
        </label>
        <select name="reason" defaultValue={reason ?? ""} aria-label="Reason" className="h-9 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 text-[13px] font-medium outline-none focus:ring-2 focus:ring-rc-ink">
          <option value="">Reason: All</option>
          {DNC_REASONS.map((r) => <option key={r} value={r}>{DNC_REASON_LABEL[r]}{v ? ` (${v.byReason[r]})` : ""}</option>)}
        </select>
        <button type="submit" className={buttonClass("secondary", "md")}>Apply</button>
        {filtered && <Link href="/dnc" className="text-[13px] text-rc-text-2 underline">Clear</Link>}
      </form>

      {!v ? (
        <div role="alert" className="rounded-rc-card border border-rc-border bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load the Do not call list. Refresh to try again.</div>
      ) : (
        <DataTable label="Do not call numbers">
          <thead><tr><Th>Number</Th><Th>Homeowner</Th><Th>Reason</Th><Th>Added by</Th><Th>Date (PT)</Th><Th>From</Th><Th align="right"><span className="sr-only">Remove</span></Th></tr></thead>
          <tbody>
            {v.rows.length === 0 && <EmptyRow cols={7}>{filtered ? "No numbers match these filters." : "The Do not call list is empty."}</EmptyRow>}
            {v.rows.map((r) => (
              <Tr key={r.id}>
                <Td mono>{r.phone}</Td>
                <Td className="font-medium">{r.leadId && r.homeowner ? <Link href={`/leads/${r.leadId}`} className="text-rc-text no-underline hover:underline">{r.homeowner}</Link> : <span className="text-rc-muted">—</span>}</Td>
                <Td><Pill tone={REASON_TONE[r.reason]}>{r.reasonLabel}</Pill></Td>
                <Td className={r.addedBy.system ? "text-rc-text-2" : ""}>{r.addedBy.name}</Td>
                <Td mono>{when(r.at)}</Td>
                <Td>{r.callHref ? <Link href={r.callHref} className="inline-flex items-center text-[13px] text-rc-info-text underline">Call<ChevronRight className="size-3" aria-hidden="true" /></Link> : <span className="text-[13px] text-rc-muted">{r.reason === "import" ? "Import" : r.reason === "sms_stop" ? "Text" : "—"}</span>}</Td>
                <Td align="right">
                  <ConfirmModal action={removeDncAction} fields={{ id: r.id }} disabled={!del} disabledReason="Admin only"
                    trigger="Remove…" triggerVariant="danger" title={`Remove ${r.phone} from Do not call?`}
                    field={{ kind: "reason", name: "reason", label: "Reason (required)", placeholder: "e.g. Homeowner called back and asked for Tal", minLength: 3 }}
                    cancel="Keep on list" confirm="Remove number">
                    <p className="m-0">{why(r)} Reconnect will be able to call this number after you remove it. Matching leads stay suppressed until someone clears the flag.</p>
                    <p className="mb-0 mt-2 text-xs text-rc-muted">The reason is written to the audit log.</p>
                  </ConfirmModal>
                </Td>
              </Tr>
            ))}
          </tbody>
        </DataTable>
      )}
      <p className="m-0 text-[13px] text-rc-muted">Numbers also land here when someone texts STOP, or from a list import. Removing one needs an admin and a reason.</p>
    </div>
  );
}
