/** Sidebar structure and breadcrumbs. Shared by the server layout (counts, permissions) and the client shell. */
export type NavKey = "floor" | "calls" | "calendar" | "leads" | "queue" | "campaigns" | "dnc" | "health" | "qa" | "settings" | "integrations" | "help";
export type NavItem = { key: NavKey; href: string; label: string; count?: number; status?: "ok" | "warn" | null; placeholder?: boolean };
export type NavGroup = { label: string | null; items: NavItem[] };

/** First match wins: [path prefix, group, page]. */
const CRUMBS: [string, string, string][] = [
  ["/calls/", "Calls", "Call"], ["/calls", "Operate", "Calls"], ["/calendar/availability", "Calendar", "Edit availability"], ["/calendar", "Operate", "Calendar"],
  ["/leads/", "Leads", "Lead"], ["/leads", "Pipeline", "Leads"], ["/queue", "Pipeline", "Calls to make"],
  ["/campaigns/", "Campaigns", "Campaign"], ["/campaigns", "Pipeline", "Campaigns"], ["/dnc", "Compliance", "Do not call"],
  ["/health", "Monitor", "Health"], ["/qa", "Monitor", "QA checks"], ["/settings", "Settings", "Settings"], ["/account", "Account", "Profile"], ["/ui-kit", "Settings", "UI kit"],
];
export function crumbsFor(path: string): [string, string] {
  if (path === "/") return ["Operate", "Floor"];
  // "/calls/" matches detail pages only; "/calls" matches the list and anything under it not caught above.
  const m = CRUMBS.find(([p]) => (p.endsWith("/") ? path.startsWith(p) && path.length > p.length : path === p || path.startsWith(`${p}/`)));
  return m ? [m[1], m[2]] : ["Reconnect", ""];
}
export const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
