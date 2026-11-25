export type Role = "admin" | "operator" | "viewer";
export const PERMISSIONS = [
  "view", "recordings", "booking_manage", "leads_manage", "call_now", "campaign_manage", "dnc_add", "dnc_delete",
  "kill_switch_on", "kill_switch_off", "mode_live", "sms_toggle", "dialer_links", "test_numbers", "agent_versions", "show_numbers", "booking_call_number", "audit_view", "health_view", "qa_view", "calls_manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];
const A = "admin", O = "operator", V = "viewer";
/** Matrix from spec section 3. */
export const MATRIX: Record<Permission, Role[]> = {
  view: [A, O, V], recordings: [A, O, V], booking_manage: [A, O, V],
  leads_manage: [A, O], call_now: [A, O], campaign_manage: [A, O], dnc_add: [A, O], dnc_delete: [A],
  kill_switch_on: [A, O], kill_switch_off: [A], mode_live: [A], sms_toggle: [A], dialer_links: [A], test_numbers: [A], agent_versions: [A],
  show_numbers: [A, O], audit_view: [A],
  // Tal (viewer) calls booked homeowners back from /tal: reveals that booking's number only, audited (decided 2026-11-25).
  booking_call_number: [A, O, V],
  // Phase 2 read models and call maintenance (re-ingest, re-fetch recording). Spec is silent: operational screens for admin and operator only.
  health_view: [A, O], qa_view: [A, O], calls_manage: [A, O],
};
export const can = (role: Role | undefined, perm: Permission) => !!role && MATRIX[perm].includes(role);
export class ForbiddenError extends Error { status = 403; constructor(perm: Permission) { super(`Forbidden: ${perm}`); } }
export class UnauthorizedError extends Error { status = 401; constructor() { super("Unauthorized"); } }
