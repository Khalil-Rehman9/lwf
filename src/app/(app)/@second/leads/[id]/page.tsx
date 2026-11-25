import Link from "next/link";
import { Plus } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { leadsMenu } from "@/lib/read-leads";
import { MenuFooterLink, SecondMenu, type MenuGroup } from "@/components/rc/second-menu";

/** Lead detail second menu: Booked, Call back, In progress, Blocked (+ Declined); chips All / Callable / Blocked. */
export default async function LeadsSecondMenu({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) return null;
  const { id } = await params;
  const m = await leadsMenu(s).catch(() => null);
  if (!m) return null;
  const g = (key: keyof typeof m.groups, label: string, dot: MenuGroup["dot"]): MenuGroup => ({ key, label, dot, items: m.groups[key].map((i) => ({ id: i.id, href: `/leads/${i.id}`, name: i.name, sub: i.sub, dot: i.dot })) });
  const groups = [g("booked", "Booked", "success"), g("callback", "Call back", "warning"), g("progress", "In progress", "live"), g("blocked", "Blocked", "danger"), g("other", "Declined", "neutral")];
  return (
    <SecondMenu storeKey="leads" title="Leads" count={m.total} activeId={id} searchLabel={`Search ${m.total} leads`} groups={groups}
      primary={can(s.role, "leads_manage") ? <Link key="upload" href="/leads?panel=upload" className="flex h-11 items-center justify-center gap-2 rounded-full bg-rc-ink text-[15px] font-medium text-rc-on-ink no-underline hover:bg-rc-ink-hover hover:text-rc-on-ink hover:no-underline"><Plus className="size-4" aria-hidden="true" />Upload leads</Link> : undefined}
      chips={[{ key: "all", label: "All", groups: null }, { key: "callable", label: "Callable", groups: ["booked", "callback", "progress", "other"] }, { key: "blocked", label: "Blocked", groups: ["blocked"] }]}
      footer={<MenuFooterLink href="/leads" count={m.total}>Open leads table</MenuFooterLink>} />
  );
}
