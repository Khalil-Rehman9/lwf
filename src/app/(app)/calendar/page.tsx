import Link from "next/link";
import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { calendarData } from "@/lib/queries";
import { fmtPT, ptParts, ptToUtc } from "@/lib/time";
import { CalendarGrid, type GridSlot, type GridDay } from "@/components/calendar-grid";
import { ActionForm, ActionButton } from "@/components/action-form";
import { addRuleAction, removeRuleAction } from "@/app/actions/calendar";
import { Badge, Card, Empty, ErrorBox, Label, PageHeader, TableWrap, btnCls, inputCls, tableCls, tdCls, thCls } from "@/components/ui";
import { human } from "@/components/format";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mondayOf = (d: string) => { const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); return addDays(d, wd === 0 ? -6 : 1 - wd); };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams;
  const view = sp.view === "list" ? "list" : "week"; const offset = Math.max(-52, Math.min(52, Number(sp.week) || 0));
  const now = new Date(); const today = ptParts(now).date;
  const monday = addDays(mondayOf(today), offset * 7);
  let data: Awaited<ReturnType<typeof calendarData>> | null = null;
  try { data = await calendarData(s, ptToUtc(monday, "00:00"), 7, now); } catch { /* error box */ }
  const edit = can(s.role, "booking_manage");
  const rules = await db.select().from(schema.availability).orderBy(asc(schema.availability.weekday), asc(schema.availability.date), asc(schema.availability.start)).catch(() => null);

  const slots: GridSlot[] = (data?.slots ?? []).map((x) => ({ startAt: x.startAt, date: fmtPT(x.startAt, "yyyy-MM-dd"), time: fmtPT(x.startAt, "HH:mm"), label: x.startAtPT, status: x.status, past: x.past, blockedBy: x.blockedBy, booking: x.booking }));
  const days: GridDay[] = Array.from({ length: 7 }, (_, i) => { const d = addDays(monday, i); return { date: d, today: d === today, label: fmtPT(ptToUtc(d, "12:00"), "EEE MMM d") }; });
  const times = [...new Set(slots.map((x) => x.time))].sort();
  const openOptions = slots.filter((x) => x.status === "open" && !x.past).map((x) => ({ startAt: x.startAt, label: x.label }));
  const list = slots.filter((x) => x.booking);
  const q = (o: number, v = view) => `/calendar?week=${o}&view=${v}`;
  return (
    <>
      <PageHeader title="Tal's calendar" sub="Pacific time. 10-minute bookings; Reconnect only offers open slots.">
        <div role="group" aria-label="View" className="flex overflow-hidden rounded-full border border-field text-sm">
          <Link href={q(offset, "week")} aria-current={view === "week"} className={`inline-flex min-h-10 items-center px-4 font-medium hover:no-underline ${view === "week" ? "bg-brand text-white" : "bg-card hover:bg-card-muted"}`}>Week</Link>
          <Link href={q(offset, "list")} aria-current={view === "list"} className={`inline-flex min-h-10 items-center px-4 font-medium hover:no-underline ${view === "list" ? "bg-brand text-white" : "bg-card hover:bg-card-muted"}`}>List</Link>
        </div>
        <Link className={btnCls} href={q(offset - 1)}>Previous week</Link>
        <Link className={btnCls} href={q(0)}>This week</Link>
        <Link className={btnCls} href={q(offset + 1)}>Next week</Link>
      </PageHeader>
      <p className="mb-3 text-sm font-medium">{days[0].label} to {days[6].label}</p>
      {!data ? <ErrorBox>Could not load the calendar.</ErrorBox> : view === "week" ? (
        times.length === 0 ? <Empty>No availability this week. Add weekly hours below.</Empty> : <CalendarGrid days={days} times={times} slots={slots} openOptions={openOptions} canEdit={edit} />
      ) : (
        <div className="flex flex-col gap-4">
          {list.length === 0 ? <Empty>No bookings this week.</Empty> : (
            <TableWrap><table className={tableCls}><thead><tr>{["When (PT)", "Homeowner", "Phone", "Status", "Notes"].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
              <tbody>{list.map((x) => <tr key={x.startAt}><td className={`${tdCls} whitespace-nowrap`}>{x.label}</td><td className={tdCls}>{x.booking?.leadId ? <Link className="text-link hover:underline" href={`/leads/${x.booking.leadId}`}>{x.booking.leadName}</Link> : (x.booking?.leadName ?? "Manual booking")}</td><td className={`${tdCls} tabular-nums`}>{x.booking?.phone ?? "—"}</td><td className={tdCls}><Badge tone={x.status === "confirmed" ? "good" : "brand"}>{human(x.status)}</Badge></td><td className={tdCls}>{x.booking?.notes ?? ""}</td></tr>)}</tbody></table></TableWrap>
          )}
          {data.closed.length > 0 && <Card title="Cancelled, no-show and done"><ul className="text-sm">{data.closed.map((c) => <li key={c.id} className="flex justify-between py-1"><span>{c.startAtPT} · {c.leadName ?? "Manual"}</span><Badge>{human(c.status)}</Badge></li>)}</ul></Card>}
          <p className="text-xs text-muted">{openOptions.length} open slot(s) left this week. Use the week view to book or block a slot.</p>
        </div>
      )}

      <Card title="Availability (what Reconnect may offer)" className="mt-6">
        {!rules ? <ErrorBox>Could not load availability rules.</ErrorBox> : rules.length === 0 ? <Empty>No rules: Reconnect has nothing to offer.</Empty> : (
          <ul className="mb-4 divide-y divide-border text-sm">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="flex items-center gap-2"><Badge tone={r.type === "open" ? "good" : "neutral"}>{human(r.type)}</Badge>{r.weekday != null ? `Every ${WD[r.weekday]}` : r.date} · {r.start} to {r.end} PT{r.note && <span className="text-muted"> · {r.note}</span>}</span>
                {edit && <ActionButton action={removeRuleAction} fields={{ id: r.id }} label="Remove" variant="danger" confirm="Remove this rule?" />}
              </li>
            ))}
          </ul>
        )}
        {edit && (
          <ActionForm action={addRuleAction} submit="Add rule" variant="primary" resetOnSuccess>
            <Label>Applies to<select name="kind" className={inputCls} defaultValue="weekday"><option value="weekday">Weekday (repeats)</option><option value="date">One date</option></select></Label>
            <Label>Weekday<select name="weekday" className={inputCls} defaultValue="1">{WD.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></Label>
            <Label>Date<input type="date" name="date" className={inputCls} /></Label>
            <Label>From<input type="time" name="start" required defaultValue="10:00" className={inputCls} /></Label>
            <Label>To<input type="time" name="end" required defaultValue="16:00" className={inputCls} /></Label>
            <Label>Type<select name="type" className={inputCls}><option value="open">Open</option><option value="blocked">Blocked</option></select></Label>
            <Label>Note<input name="note" maxLength={100} className={inputCls} /></Label>
          </ActionForm>
        )}
        <p className="mt-2 text-xs text-muted">Pick “Weekday” or “One date” and fill the matching field. US federal holidays are blocked automatically.</p>
      </Card>
    </>
  );
}
