import { getSession } from "@/lib/auth";
import { callsMenu } from "@/lib/queries";
import { MenuFooterLink, SecondMenu, type MenuGroup } from "@/components/rc/second-menu";

/** Call detail second menu: Live now, Needs you, Booked, Other results (latest call per homeowner, last 7 days). */
export default async function CallsSecondMenu({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(); if (!s) return null;
  const { id } = await params;
  const m = await callsMenu(s).catch(() => null);
  if (!m) return null;
  const g = (key: keyof typeof m.groups, label: string, dot: MenuGroup["dot"]): MenuGroup => ({ key, label, dot, items: m.groups[key].map((i) => ({ id: i.id, href: `/calls/${i.id}`, name: i.name, sub: i.sub, dot: i.dot as MenuGroup["dot"] })) });
  const groups = [g("live", "Live now", "live"), g("needs", "Needs you", "warning"), g("booked", "Booked", "success"), g("other", "Other results", "neutral")];
  return (
    <SecondMenu storeKey="calls" title="Calls" count={m.total} activeId={id} searchLabel={`Search ${m.total} calls`} groups={groups}
      chips={[{ key: "all", label: "All", groups: null }, { key: "needs", label: "Needs you", groups: ["needs"] }, { key: "booked", label: "Booked", groups: ["booked"] }]}
      footer={<MenuFooterLink href="/calls" count={m.total}>Open calls table</MenuFooterLink>} />
  );
}
