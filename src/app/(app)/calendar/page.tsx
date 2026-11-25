import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { CalendarCog, ChevronLeft, ChevronRight } from "lucide-react";
import { db, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { addDays, bookingDetail, calendarWeek, dayShort, isDate, mondayOf, openSlotsAhead, rangeLabel, type CalEvent } from "@/lib/read-calendar";
import { clockPT } from "@/lib/format-pt";
import { fmtPT, ptParts } from "@/lib/time";
import { openPanelHref, readPanel, withParam } from "@/lib/panel-url";
import { ButtonLink, DataTable, EmptyRow, InfoBox, RowLink, Segmented, segmentClass, Stack, Td, Th, Tr, buttonClass } from "@/components/rc";
import { Legend, TimeGrid } from "@/components/calendar/week-grid";
import { BlockTimeDrawer, BookingDrawer, BookingStatusPill, RuleDrawer, SlotDrawer } from "@/components/calendar/drawers";
import { LO_NAME } from "@/agents/variables";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PATH = "/calendar";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const VIEWS = ["day", "week", "list"] as const;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const now = new Date(); const today = ptParts(now).date;
  const view = (VIEWS as readonly string[]).includes(one(sp.view) ?? "") ? (one(sp.view) as (typeof VIEWS)[number]) : "week";
  const anchor = isDate(one(sp.date)) ? one(sp.date)! : today;
  const first = view === "day" ? anchor : mondayOf(anchor); const days = view === "day" ? 1 : 7;
  const step = view === "day" ? 1 : 7;
  const canEdit = can(s.role, "booking_manage");
  const { panel, id } = readPanel(sp);

  const data = await calendarWeek(s, first, days, now).catch(() => null);
  const [booking, openSlots, rule] = await Promise.all([
    panel === "booking" && id ? bookingDetail(s, id, now).catch(() => null) : null,
    panel === "booking" && id ? openSlotsAhead(s, now).catch(() => []) : [],
    panel === "rule" && id ? db.select().from(schema.availability).where(eq(schema.availability.id, id)).then((r) => r[0] ?? null).catch(() => null) : null,
  ]);
  const slotAt = panel === "slot" && id && !Number.isNaN(new Date(id).getTime()) ? new Date(id) : null;

  const nav = (date: string | null) => { const p = { ...sp }; delete p.panel; delete p.id; return withParam(PATH, p, "date", date); };
  const hrefFor = (e: CalEvent, date: string) => {
    const p = { ...sp, date };
    return e.kind === "booking" ? openPanelHref(PATH, p, "booking", e.id) : e.kind === "open" ? openPanelHref(PATH, p, "slot", e.startAt) : openPanelHref(PATH, p, "rule", e.ruleId);
  };
  const hasOpen = data?.days.some((d) => d.events.some((e) => e.kind === "open"));
  const hasBooking = !!data?.bookings.some((b) => b.status !== "cancelled");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[260px] flex-[1_1_320px]">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Tal&apos;s calendar</h1>
          <p className="mb-0 mt-1 text-sm text-rc-muted">10-minute calls Reconnect books for {LO_NAME} · Pacific time{data ? <> · <span className="text-rc-text">{data.upcoming} upcoming {view === "day" ? "this day" : "this week"}</span></> : null}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Link href={nav(addDays(anchor, -step))} aria-label={view === "day" ? "Previous day" : "Previous week"} className={buttonClass("secondary", "md", "!w-9 !px-0")}><ChevronLeft aria-hidden="true" /></Link>
          <Link href={nav(null)} className={buttonClass("secondary", "md")}>Today</Link>
          <Link href={nav(addDays(anchor, step))} aria-label={view === "day" ? "Next day" : "Next week"} className={buttonClass("secondary", "md", "!w-9 !px-0")}><ChevronRight aria-hidden="true" /></Link>
          <span className="rc-num px-2 text-[13px]" aria-live="polite">{view === "day" ? `${dayShort(first).toUpperCase()}, ${first.slice(0, 4)}` : rangeLabel(first, addDays(first, 6))}</span>
        </div>
        <Segmented label="View">
          {VIEWS.map((v) => <Link key={v} href={withParam(PATH, sp, "view", v === "week" ? null : v)} aria-current={view === v || undefined} className={segmentClass(view === v)}>{v[0].toUpperCase() + v.slice(1)}</Link>)}
        </Segmented>
        <ButtonLink href="/calendar/availability" variant="primary" icon={<CalendarCog aria-hidden="true" />}>Edit availability</ButtonLink>
      </div>

      {!data ? (
        <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load the calendar. Refresh the page.</div>
      ) : view === "list" ? (
        <DataTable label={`Bookings ${rangeLabel(first, addDays(first, 6))}`}>
          <thead><tr><Th>When</Th><Th>Homeowner</Th><Th>Status</Th><Th>Booked by</Th></tr></thead>
          <tbody>
            {data.bookings.length === 0 && <EmptyRow cols={4}>No bookings this week.{hasOpen ? " Open slots are waiting for Reconnect to offer." : ""}</EmptyRow>}
            {data.bookings.map((b) => {
              const href = openPanelHref(PATH, { ...sp, date: b.date }, "booking", b.id);
              return (
                <Tr key={b.id} href={href} selected={panel === "booking" && id === b.id}>
                  <Td mono><RowLink href={href}><Stack mono top={clockPT(b.startAt)} bottom={dayShort(b.date)} /></RowLink></Td>
                  <Td><Stack top={b.name} bottom={b.city ?? "—"} /></Td>
                  <Td><BookingStatusPill status={b.status} /></Td>
                  <Td className="text-[13px] text-rc-text-2">{b.createdBy === "agent" ? "Reconnect" : "By hand"}</Td>
                </Tr>
              );
            })}
          </tbody>
        </DataTable>
      ) : (
        <>
          {!hasOpen && !hasBooking && <InfoBox>No open hours {view === "day" ? "this day" : "this week"}. <Link href="/calendar/availability" className="font-medium text-rc-text underline">Edit availability</Link> to let Reconnect offer slots.</InfoBox>}
          <section aria-label={view === "day" ? "Day" : "Week"} className="overflow-hidden rounded-rc-card border border-rc-border">
            <Legend />
            <TimeGrid days={data.days} startMin={data.startMin} endMin={data.endMin} nowMin={data.nowMin} hrefFor={hrefFor} day={view === "day"} />
          </section>
        </>
      )}

      {panel === "booking" && <BookingDrawer b={booking} openSlots={openSlots} canEdit={canEdit} />}
      {panel === "slot" && slotAt && <SlotDrawer startAt={slotAt.toISOString()} label={`${fmtPT(slotAt, "EEE MMM d · h:mm a")} PT`} canEdit={canEdit} />}
      {panel === "rule" && <RuleDrawer canEdit={canEdit} rule={rule && { id: rule.id, label: rule.note || "Blocked", repeats: rule.date == null, when: `${rule.date ? dayShort(rule.date) : `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][rule.weekday ?? 0]}`} · ${rule.start}–${rule.end} PT` }} />}
      {panel === "block" && <BlockTimeDrawer date={anchor < today ? today : anchor} canEdit={canEdit} />}
    </div>
  );
}
