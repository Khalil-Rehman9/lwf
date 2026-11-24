import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getSettings, effectiveMode, envFlags } from "@/lib/settings";
import { Rail, Topbar, type NavItem } from "@/components/nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  if (!s) redirect("/login");
  let mode: "test" | "live" = "test"; let killSwitch = false; let dialerOff = false;
  try { const st = await getSettings(); mode = effectiveMode(st); killSwitch = st.killSwitch; dialerOff = !envFlags().dialerEnabled; } catch { /* the pages show their own load errors */ }
  const items: NavItem[] = [
    { href: "/", label: "Floor", icon: "floor" }, { href: "/calls", label: "Calls", icon: "calls" }, { href: "/leads", label: "Leads", icon: "leads" },
    { href: "/campaigns", label: "Campaigns", icon: "campaigns" }, { href: "/calendar", label: "Calendar", icon: "calendar" }, { href: "/dnc", label: "Do not call", icon: "dnc" },
    { href: "/settings", label: "Settings", icon: "settings", badge: killSwitch ? { text: "!", warn: true } : undefined },
    ...(can(s.role, "health_view") ? [{ href: "/health", label: "Health", icon: "health" }] : []),
    ...(can(s.role, "qa_view") ? [{ href: "/qa", label: "QA", icon: "qa" }] : []),
  ];
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Rail items={items} username={s.username} role={s.role} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar username={s.username} role={s.role} mode={mode} killSwitch={killSwitch} dialerOff={dialerOff} />
        <main className="page-rise w-full max-w-[1280px] px-3 pb-10 pt-4 sm:px-4 md:pt-5">{children}</main>
      </div>
    </div>
  );
}
