import Link from "next/link";
import { Plus } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { campaignsMenu } from "@/lib/read-campaigns";
import { MenuFooterLink, SecondMenu, type MenuGroup } from "@/components/rc/second-menu";

/** Campaign detail second menu: campaigns grouped Running / Paused / Drafts / Completed (+ stopped). */
export default async function CampaignsSecondMenu({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) return null;
  const { id } = await params;
  const rows = await campaignsMenu(s).catch(() => null);
  if (!rows) return null;
  const item = (c: (typeof rows)[number]) => ({ id: c.id, href: `/campaigns/${c.id}`, name: c.name, sub: c.status === "draft" ? `${c.leads} leads · not started` : `${c.dialed} of ${c.leads} dialed · ${c.booked} booked`, dot: (c.status === "running" ? "success" : c.status === "paused" ? "warning" : c.status === "stopped" ? "danger" : "neutral") as MenuGroup["dot"] });
  const grp = (key: string, label: string, dot: MenuGroup["dot"], st: string[]): MenuGroup => ({ key, label, dot, items: rows.filter((r) => st.includes(r.status)).map(item) });
  const groups = [grp("running", "Running", "success", ["running"]), grp("paused", "Paused", "warning", ["paused"]), grp("draft", "Drafts", "neutral", ["draft"]), grp("done", "Completed", "neutral", ["completed", "stopped"])];
  return (
    <SecondMenu storeKey="campaigns" title="Campaigns" count={rows.length} activeId={id} searchLabel="Search campaigns" groups={groups}
      primary={can(s.role, "campaign_manage") ? <Link key="new" href="/campaigns?panel=new" className="flex h-11 items-center justify-center gap-2 rounded-full bg-rc-ink text-[15px] font-medium text-rc-on-ink no-underline hover:bg-rc-ink-hover hover:text-rc-on-ink hover:no-underline"><Plus className="size-4" aria-hidden="true" />New campaign</Link> : undefined}
      chips={[{ key: "all", label: "All", groups: null }, { key: "running", label: "Running", groups: ["running"] }, { key: "paused", label: "Paused", groups: ["paused"] }]}
      footer={<MenuFooterLink href="/campaigns" count={rows.length}>All campaigns</MenuFooterLink>} />
  );
}
