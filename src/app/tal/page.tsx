import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { addDays, bookingDetail, bookingsBetween, dayShort, isActive, isDate, openSlotsAhead, talWeek, toConfirm } from "@/lib/read-calendar";
import { clockPT, moneyShort } from "@/lib/format-pt";
import { ptParts } from "@/lib/time";
import { MarkTile } from "@/components/shell/logo";
import { BookingActions } from "@/components/calendar/booking-actions";
import { BookingStatusPill } from "@/components/calendar/drawers";
import { BottomSheet, CallButton } from "./sheet";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tal's calls · Reconnect" };
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Tal mobile (390px first): week strip, the day's bookings, bottom sheet per booking. Every role can view; full numbers only through the logged Call button (booking_call_number). */
export default async function TalPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login?next=/tal");
  const sp = await searchParams; const now = new Date(); const today = ptParts(now).date;
  const day = isDate(one(sp.d)) ? one(sp.d)! : today;
  const list = one(sp.view) === "list";
  const bId = one(sp.b) ?? null;
  const [wk, upcoming, b, slots] = await Promise.all([
    talWeek(s, day, now).catch(() => null),
    list ? bookingsBetween(s, today, 21).then((r) => r.filter((x) => isActive(x.status) && new Date(x.startAt) > now)).catch(() => null) : null,
    bId ? bookingDetail(s, bId, now).catch(() => null) : null,
    bId ? openSlotsAhead(s, now).catch(() => []) : [],
  ]);
  const canEdit = can(s.role, "booking_manage");
  const q = (p: Record<string, string | null>) => { const u = new URLSearchParams(); const all = { d: day === today ? null : day, view: list ? "list" : null, ...p }; for (const [k, v] of Object.entries(all)) if (v) u.set(k, v); return u.size ? `/tal?${u}` : "/tal"; };
  const title = list ? "Upcoming" : day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : day === addDays(today, -1) ? "Yesterday" : dayShort(day);
  const rows = list ? upcoming : wk?.list ?? null;

  return (
    <main id="main-content" className="min-h-screen bg-rc-canvas">
      <div className="mx-auto flex min-h-screen max-w-[480px] flex-col bg-rc-canvas px-[18px] pb-10 pt-4">
        <header className="flex items-center gap-3">
          <Link href="/tal" aria-label="Reconnect, today" className="flex min-h-11 items-center gap-2 no-underline hover:no-underline">
            <MarkTile size={30} />
            <span className="flex flex-col gap-[2px] font-logo leading-none"><span className="text-[16px] font-bold tracking-[-0.02em] text-rc-text">Re<span className="text-rc-text-2">connect</span></span><span className="text-[10px] text-rc-muted">by ReStructure AI</span></span>
          </Link>
          <span className="ml-auto flex size-9 items-center justify-center rounded-full border border-rc-border bg-rc-surface font-mono text-xs font-semibold uppercase" title={`${s.username} · ${s.role}`} aria-label={`Signed in as ${s.username}`}>{s.username.slice(0, 2)}</span>
        </header>

        <div className="mt-4 flex items-end gap-3">
          <div className="min-w-0 flex-1"><div className="rc-label">Tal&apos;s calls · PT</div><h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">{title}</h1></div>
          <Link href={list ? q({ view: null }) : q({ view: "list", d: null })} className="inline-flex h-11 min-w-11 items-center justify-center rounded-full border border-rc-border bg-rc-surface px-3.5 text-sm font-medium text-rc-text no-underline hover:bg-rc-canvas hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink">{list ? "Day" : "List"}</Link>
        </div>

        {!list && wk && (
          <nav aria-label="Week" className="-mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
            <Link href={q({ d: addDays(wk.first, -7) })} aria-label="Previous week" className="sr-only focus:not-sr-only">Previous week</Link>
            {wk.strip.map((d) => {
              const sel = d.date === day;
              return (
                <Link key={d.date} href={q({ d: d.date === today ? null : d.date })} aria-current={sel ? "date" : undefined} aria-label={`${dayShort(d.date)}${d.dot ? ", has bookings" : ""}`}
                  className={`flex h-[62px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[12px] no-underline hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-1 ${sel ? "bg-rc-ink text-rc-on-ink" : "bg-rc-tile-hover text-rc-text hover:bg-rc-border"} ${d.today && !sel ? "ring-[1.5px] ring-inset ring-rc-ink" : ""}`}>
                  <span className={`text-xs ${sel ? "text-rc-dark-muted" : "text-rc-text-2"}`}>{d.dow}</span>
                  <span className="rc-num text-lg font-medium leading-none">{d.dom}</span>
                  <span aria-hidden="true" className="size-[5px] rounded-full" style={{ background: d.dot === "warning" ? "var(--rc-warning)" : d.dot ? (sel ? "var(--rc-on-ink)" : "var(--rc-ink)") : "transparent" }} />
                </Link>
              );
            })}
            <Link href={q({ d: addDays(wk.first, 7) })} aria-label="Next week" className="sr-only focus:not-sr-only">Next week</Link>
          </nav>
        )}

        {!rows ? (
          <div role="alert" className="mt-6 rounded-rc-card bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load bookings. Pull to refresh.</div>
        ) : (
          <section aria-label="Bookings" className="mt-5">
            {!list && <h2 className="rc-label m-0 mb-2.5 font-normal">{dayShort(day).toUpperCase()} · {rows.length} {rows.length === 1 ? "CALL" : "CALLS"}</h2>}
            {rows.length === 0 && <p className="rounded-rc-card border border-dashed border-rc-border-strong px-4 py-8 text-center text-sm text-rc-muted">{list ? "No upcoming calls in the next 3 weeks." : "No calls this day."}</p>}
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {rows.map((r, i) => {
                const showDay = list && (i === 0 || rows[i - 1].date !== r.date);
                return (
                  <li key={r.id}>
                    {showDay && <h2 className="rc-label m-0 mb-2 mt-3 font-normal">{dayShort(r.date).toUpperCase()}</h2>}
                    <Link href={q({ b: r.id, d: list ? null : day === today ? null : day })} scroll={false}
                      className="flex items-center gap-4 rounded-[14px] border border-rc-border bg-rc-surface px-4 py-3.5 text-rc-text no-underline animate-[rc-rise_.32s_var(--rc-ease-enter)_both] hover:no-underline hover:shadow-rc-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink"
                      style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}>
                      <span className="w-[62px] shrink-0"><span className="rc-num block text-[17px] font-medium leading-tight">{clockPT(r.startAt)}</span><span className="block font-mono text-[11px] text-rc-muted">10 min</span></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">{r.name}</span>
                        <span className="block truncate text-[13px] text-rc-text-2">{r.city ?? "—"}</span>
                        <span className="mt-1.5 inline-block">{toConfirm(r.status) ? <span className="inline-flex h-6 items-center rounded-full bg-rc-warning-tint px-2.5 text-xs font-medium text-rc-warning-strong">Tap to confirm</span> : <BookingStatusPill status={r.status} />}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-rc-muted" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {bId && (b ? (
        <BottomSheet title={b.name}>
          <p className="rc-num m-0 mt-1 text-[13px] text-rc-text-2">{b.whenShort}{b.city ? ` · ${b.city}` : ""}</p>
          <div className="mt-3"><BookingStatusPill status={b.status} /></div>
          <div className="mt-3 rounded-[12px] bg-rc-subtle px-3.5 py-3">
            <div className="rc-label">From Reconnect&apos;s call</div>
            <p className="m-0 mt-1.5 text-[15px] leading-snug">{b.summary ?? (b.callId ? "No summary for this call yet." : "Booked by hand, no call.")}</p>
          </div>
          <dl className="m-0 mt-3 grid grid-cols-3 gap-2">
            {([["AVM", moneyShort(b.avm)], ["LTV", b.ltv == null ? "—" : `${Math.round(b.ltv * (b.ltv <= 1.5 ? 100 : 1))}%`], ["Rate", b.rate == null ? "—" : `${b.rate}%`]] as const).map(([k, v]) => (
              <div key={k} className="rounded-[12px] border border-rc-border px-2 py-2.5 text-center"><dt className="rc-label">{k}</dt><dd className="rc-num m-0 mt-0.5 text-[15px] font-medium">{v}</dd></div>
            ))}
          </dl>
          <div className="mt-3"><CallButton bookingId={b.id} masked={b.phone} allowed={can(s.role, "booking_call_number")} /></div>
          <div className="mt-3"><BookingActions id={b.id} status={b.status} callId={b.callId} recording={b.hasRecording} openSlots={slots} canEdit={canEdit} mobile /></div>
        </BottomSheet>
      ) : (
        <BottomSheet title="Booking not found"><p className="text-sm text-rc-muted">This booking no longer exists.</p></BottomSheet>
      ))}
    </main>
  );
}
