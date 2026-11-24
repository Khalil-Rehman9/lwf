---
name: rbac-auth
description: Authentication and role-based access for admin/operator/viewer, server-side enforcement, audit and PII masking.
---
# Auth + RBAC
- Credentials login, password hashing with argon2 or bcrypt, httpOnly secure sameSite=lax session cookie, rate-limit login attempts.
- Roles: `admin | operator | viewer`. Single source: `src/lib/rbac.ts` exporting a `can(role, permission)` map copied from spec section 3. Permissions are named (`leads.upload`, `dnc.delete`, `killswitch.off`, `settings.mode`, ...).
- Use `await requirePermission('x')` at the top of every server action/route handler; UI hiding is cosmetic only.
- Write a test that iterates the full matrix.
- Audit: Settings, mode, kill switch, DNC add/remove, campaign actions, agent version changes, "Show numbers".
- Masked phones everywhere by default; full number only through an audited action.
