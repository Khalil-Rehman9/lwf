import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { availabilityRules } from "@/lib/read-calendar";
import { readPanel } from "@/lib/panel-url";
import { ptParts } from "@/lib/time";
import { BlockTimeDrawer } from "@/components/calendar/drawers";
import { AvailabilityEditor } from "./editor";

export const dynamic = "force-dynamic";

export default async function AvailabilityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const { panel } = readPanel(sp);
  const rules = await availabilityRules(s).catch(() => null);
  const canEdit = can(s.role, "booking_manage");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/calendar" className="inline-flex items-center gap-1 text-[13px] text-rc-muted no-underline hover:text-rc-text"><ChevronLeft className="size-3.5" aria-hidden="true" />Calendar</Link>
        <div className="mt-1 flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-[1_1_420px]">
            <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">When can Reconnect book Tal?</h1>
            <p className="mb-0 mt-1 text-sm text-rc-muted">Click or drag over half-hours. The grid is saved as the rules below. Reconnect offers the next two open slots on each call · Pacific time</p>
          </div>
          <span title="Call length is fixed" className="inline-flex h-8 items-center gap-1 rounded-full border border-rc-border bg-rc-canvas px-3 text-[13px] text-rc-text-2"><span className="rc-num font-medium text-rc-text">10</span>-minute calls · fixed</span>
        </div>
      </div>
      {!rules
        ? <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load availability. Refresh the page.</div>
        : <AvailabilityEditor initial={rules} canEdit={canEdit} />}
      {panel === "block" && <BlockTimeDrawer date={ptParts(new Date()).date} canEdit={canEdit} />}
    </div>
  );
}
