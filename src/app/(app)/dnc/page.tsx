import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listDnc } from "@/lib/queries";
import { ActionForm } from "@/components/action-form";
import { addDncAction, removeDncAction } from "@/app/actions/dnc";
import { Badge, Card, Empty, ErrorBox, Label, PageHeader, TableWrap, inputCls, tableCls, tdCls, thCls } from "@/components/ui";
import { human } from "@/components/format";
import { fmtPT } from "@/lib/time";

export default async function DncPage() {
  const s = await getSession(); if (!s) redirect("/login");
  let rows: Awaited<ReturnType<typeof listDnc>> | null = null;
  try { rows = await listDnc(s); } catch { /* error box */ }
  const add = can(s.role, "dnc_add"); const del = can(s.role, "dnc_delete");
  return (
    <>
      <PageHeader title="Do not call" sub="Numbers Reconnect never calls or texts. Sources: agent request, SMS STOP, manual, import." />
      {add && (
        <Card title="Add a number" className="mb-5">
          <ActionForm action={addDncAction} submit="Add to Do not call" resetOnSuccess>
            <Label>Phone number<input name="phone" required inputMode="tel" autoComplete="off" placeholder="(555) 555-0100" className={`${inputCls} w-52`} /></Label>
          </ActionForm>
        </Card>
      )}
      {!rows ? <ErrorBox>Could not load the list.</ErrorBox> : rows.length === 0 ? <Empty>The Do not call list is empty.</Empty> : (
        <TableWrap>
          <table className={tableCls}>
            <thead><tr>{["Number", "Lead", "Reason", "Added (PT)", "Call", del ? "Remove" : ""].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${tdCls} tabular-nums`}>{r.phone}</td><td className={tdCls}>{r.lead ?? <span className="text-muted">—</span>}</td>
                  <td className={tdCls}><Badge tone={r.reason === "manual" ? "neutral" : "warn"}>{human(r.reason)}</Badge></td>
                  <td className={`${tdCls} whitespace-nowrap`}>{fmtPT(r.at)}</td>
                  <td className={tdCls}>{r.callHref ? <Link className="text-link hover:underline" href={r.callHref}>Open call</Link> : "—"}</td>
                  <td className={tdCls}>{del && (
                    <ActionForm action={removeDncAction} submit="Remove" variant="danger" confirm="Remove this number from Do not call? This is logged." className="flex items-center gap-2">
                      <input type="hidden" name="id" value={r.id} />
                      <input name="reason" required minLength={3} aria-label="Reason for removal" placeholder="Reason (required)" className={`${inputCls} w-44`} />
                    </ActionForm>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {!del && rows && rows.length > 0 && <p className="mt-2 text-xs text-muted">Only admins can remove entries, and a reason is required.</p>}
    </>
  );
}
