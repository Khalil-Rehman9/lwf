import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { floorView, type FloorView } from "@/lib/read-floor";
import { FloorLive, type FloorPerms } from "@/components/floor-live";

export const dynamic = "force-dynamic";

export default async function FloorPage() {
  const s = await getSession(); if (!s) redirect("/login");
  let snap: FloorView | null = null;
  try { snap = await floorView(s); } catch { snap = null; }
  if (!snap) return <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load the Floor. Refresh the page; if it keeps failing, check the database connection.</div>;
  const perms: FloorPerms = {
    callNow: can(s.role, "call_now"), callsManage: can(s.role, "calls_manage"), campaignManage: can(s.role, "campaign_manage"), leadsManage: can(s.role, "leads_manage"),
    bookingManage: can(s.role, "booking_manage"), killOn: can(s.role, "kill_switch_on"), killOff: can(s.role, "kill_switch_off"), recordings: can(s.role, "recordings"), health: can(s.role, "health_view"),
  };
  return <FloorLive initial={snap} perms={perms} />;
}
