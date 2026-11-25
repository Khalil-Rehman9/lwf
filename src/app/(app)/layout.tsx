import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { healthView, shellView } from "@/lib/queries";
import { isMissingDetail } from "@/lib/missing-page";
import { buildNotices } from "@/lib/notifications";
import { cachedShell } from "@/lib/shell-cache";
import { Sidebar } from "@/components/shell/sidebar";
import { Header, Banners, type ShellState } from "@/components/shell/header";
import type { NavGroup } from "@/components/shell/nav-config";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children, second }: { children: React.ReactNode; second: React.ReactNode }) {
  const s = await getSession();
  if (!s) redirect("/login");
  // A missing record must answer 404 here: once loading.tsx streams, the status is already 200.
  if (await isMissingDetail((await headers()).get("x-pathname")).catch(() => false)) notFound();
  // The pages show their own load errors; the shell falls back to no counts and a safe TEST state.
  const [shell, health] = await Promise.all([
    cachedShell("shell", () => shellView(s)).catch(() => null),
    can(s.role, "health_view") ? cachedShell("health", () => healthView(s)).catch(() => null) : Promise.resolve(null),
  ]);
  const c = shell?.counts;
  const groups: NavGroup[] = [
    { label: "Operate", items: [
      { key: "floor", href: "/", label: "Floor" },
      { key: "calls", href: "/calls", label: "Calls", count: c?.calls },
      { key: "calendar", href: "/calendar", label: "Calendar", count: c?.calendar },
    ] },
    { label: "Pipeline", items: [
      { key: "leads", href: "/leads", label: "Leads", count: c?.leads },
      { key: "queue", href: "/queue", label: "Calls to make", count: c?.queue },
      { key: "campaigns", href: "/campaigns", label: "Campaigns", count: c?.campaigns },
    ] },
    { label: "Compliance", items: [{ key: "dnc", href: "/dnc", label: "Do not call", count: c?.dnc }] },
  ];
  if (can(s.role, "health_view") || can(s.role, "qa_view")) {
    groups.push({ label: "Monitor", items: [
      ...(can(s.role, "health_view") ? [{ key: "health" as const, href: "/health", label: "Health", status: health ? (health.ok ? "ok" as const : "warn" as const) : null }] : []),
      ...(can(s.role, "qa_view") ? [{ key: "qa" as const, href: "/qa", label: "QA checks", count: c?.qaFailing }] : []),
    ] });
  }
  const footer: NavGroup = { label: null, items: [
    { key: "settings", href: "/settings", label: "Settings" },
    { key: "integrations", href: "/settings#set-integrations", label: "Integrations & API" },
    { key: "help", href: "#", label: "Help & support", placeholder: true },
  ] };
  const state: ShellState = { mode: shell?.mode ?? "test", killSwitch: shell?.killSwitch ?? false, smsEnabled: shell?.smsEnabled ?? true, smsHeld: shell?.smsHeld ?? 0, credits: shell?.credits ?? "unknown" };

  const notices = buildNotices({ killSwitch: state.killSwitch, smsHeld: state.smsHeld, callbacksDue: shell?.callbacksDue ?? 0, health });

  return (
    <div className="flex min-h-screen bg-rc-canvas max-md:flex-col">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-rc-control focus:bg-rc-ink focus:px-3.5 focus:py-2 focus:text-[13px] focus:font-medium focus:text-rc-on-ink">Skip to content</a>
      <Sidebar groups={groups} footer={footer} username={s.username} role={s.role} />
      <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1 items-start gap-2 p-2 outline-none md:pl-0">
        {second}
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-rc-panel border border-rc-border bg-rc-surface">
          <Header state={state} notices={notices} />
          <Banners state={state} />
          <div className="w-full max-w-[1280px] p-5">{children}</div>
        </div>
      </main>
    </div>
  );
}
