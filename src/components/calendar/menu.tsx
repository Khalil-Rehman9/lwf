import Link from "next/link";
import { CalendarDays, Clock, Plus } from "lucide-react";
import { getSession } from "@/lib/auth";
import { calendarMenu, toConfirm } from "@/lib/read-calendar";
import { LO_NAME } from "@/agents/variables";
import { MenuFooterLink, SecondMenu, type MenuGroup } from "@/components/rc/second-menu";

/** Calendar and Edit availability second menu: Tal's upcoming bookings by day (To confirm / Confirmed chips), days off, Block time. */
export async function CalendarMenu({ base, activeId }: { base: "/calendar" | "/calendar/availability"; activeId?: string }) {
  const s = await getSession(); if (!s) return null;
  const m = await calendarMenu(s).catch(() => null);
  if (!m) return null;
  const groups: MenuGroup[] = m.days.map((d) => ({
    key: d.date, label: d.label, dot: d.items.some((i) => toConfirm(i.status)) ? "warning" : "success",
    items: d.items.map((i) => ({ id: i.id, href: `/calendar?date=${d.date}&panel=booking&id=${i.id}`, name: i.name, sub: i.sub, dot: toConfirm(i.status) ? "warning" : "success", tags: [toConfirm(i.status) ? "confirm" : "confirmed"] })),
  }));
  if (m.off.length) groups.push({ key: "off", label: "Days off", dot: "neutral", items: m.off.map((o) => ({ id: o.key, href: o.key.startsWith("r-") ? `/calendar?date=${o.date}&panel=rule&id=${o.key.slice(2)}` : `/calendar?date=${o.date}`, name: o.name, sub: o.sub, dot: "neutral" })) });
  const header = (
    <div className="flex min-w-0 flex-1 items-center gap-3 rounded-rc-card border border-rc-border px-2 py-2">
      <span className="rc-num flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-rc-ink text-base font-medium text-rc-on-ink" aria-hidden="true">{m.upcoming}</span>
      <span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{LO_NAME}</span><span className="block truncate text-[13px] text-rc-muted">Pacific time · {m.upcoming} upcoming</span></span>
      <h2 className="sr-only">Tal&apos;s bookings</h2>
    </div>
  );
  return (
    <SecondMenu storeKey="calendar" title="Bookings" count={m.upcoming} activeId={activeId} searchLabel="Search bookings" groups={groups} header={header}
      primary={<Link href={`${base}?panel=block`} scroll={false} className="flex h-11 items-center justify-center gap-2 rounded-full bg-rc-ink text-[15px] font-medium text-rc-on-ink no-underline hover:bg-rc-ink-hover hover:text-rc-on-ink hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2"><Plus className="size-4" aria-hidden="true" />Block time</Link>}
      chips={[{ key: "all", label: "All", groups: null }, { key: "confirm", label: "To confirm", groups: null, tag: "confirm" }, { key: "confirmed", label: "Confirmed", groups: null, tag: "confirmed" }]}
      footer={<><MenuFooterLink href="/calendar" icon={<CalendarDays aria-hidden="true" />}>Open week view</MenuFooterLink><MenuFooterLink href="/calendar/availability" icon={<Clock aria-hidden="true" />}>Edit availability</MenuFooterLink></>} />
  );
}
