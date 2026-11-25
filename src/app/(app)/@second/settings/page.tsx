import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { MenuFooterLink, SecondMenu, type MenuGroup } from "@/components/rc/second-menu";

/** Settings second menu: section anchors (handoff: Safety, Dialer & links, Agent, Integrations, Script tests, Team & access, Audit log). */
export default async function SettingsSecondMenu() {
  const s = await getSession(); if (!s) return null;
  const items: MenuGroup["items"] = [
    { id: "set-safety", href: "/settings#set-safety", name: "Safety", sub: "Mode, kill switch, SMS, test numbers", dot: "warning" },
    { id: "set-dialer", href: "/settings#set-dialer", name: "Dialer & links", sub: "Lines, minutes, call window, links", dot: "neutral" },
    { id: "set-agent", href: "/settings#set-agent", name: "Agent", sub: "Variants A/B, versions", dot: "neutral" },
    { id: "set-integrations", href: "/settings#set-integrations", name: "Integrations", sub: "ElevenLabs, Twilio, 10DLC, dialer env", dot: "neutral" },
    { id: "set-tests", href: "/settings#set-tests", name: "Script tests", sub: "Simulated homeowners, no phone line", dot: "neutral" },
    { id: "set-team", href: "/settings#set-team", name: "Team & access", sub: "Users and roles", dot: "neutral" },
  ];
  if (can(s.role, "audit_view")) items.push({ id: "audit", href: "/health#audit", name: "Audit log", sub: "Who changed what", dot: "neutral" });
  return (
    <SecondMenu storeKey="settings" title="Settings" count={6} searchLabel="Search settings" limit={10}
      groups={[{ key: "sections", label: "Sections", dot: "neutral", items }]}
      chips={[{ key: "all", label: "All", groups: null }]}
      footer={can(s.role, "audit_view") ? <MenuFooterLink href="/health#audit">Full audit log</MenuFooterLink> : undefined} />
  );
}
