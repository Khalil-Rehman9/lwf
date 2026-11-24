# Spec coverage

Paths are under `src/` unless noted. UI sections (6.x) are implemented by the frontend on top of the read models and actions listed.

| Spec | Implemented in |
|---|---|
| 1 Overview, 2 Terms | `docs/DECISIONS.md`, `agents/` |
| 3 Roles | `lib/rbac.ts`, `lib/auth.ts`, `lib/actions-core.ts` (`guard`), `middleware.ts`; tests/rbac.test.ts |
| 4 Flow, 4.1 Gates | `lib/gates.ts` (pure), `lib/dispatcher.ts` (`reserveCall`), `lib/campaigns.ts`; tests/gates.test.ts, dispatcher.test.ts |
| 4.2 Test mode | `lib/gates.ts` (`pickTestNumber`), `lib/settings.ts` (`effectiveMode`), `lib/agent-tools.ts` (SMS to dialed test number) |
| 5 Data model | `db/schema.ts`, `db/migrations/` (0000 to 0002), `db/seed.ts` |
| 6.1 Floor | `lib/queries.ts` `floorSnapshot`, `app/api/floor/route.ts` |
| 6.2 Calls | `lib/queries.ts` `listCalls`, `callsCsv` |
| 6.3 Call detail | `lib/queries.ts` `getCallDetail`, `lib/calls.ts` (`reingestCall`, `refetchRecording`), `app/api/calls/[id]/recording/route.ts`, `lib/qa.ts` |
| 6.4 Leads, import | `lib/leads-import.ts`, `app/api/leads/import/route.ts`, `lib/queries.ts` (`listLeads`, `getLeadDetail`), `lib/actions-core.ts` (`showNumber`, `updateLeadFlags`, `callNow`) |
| 6.5 Campaigns | `lib/campaigns.ts` |
| 6.6 Calendar | `lib/availability.ts`, `lib/booking.ts`, `lib/queries.ts` `calendarData`, `listAvailabilityRules` |
| 6.7 DNC | `lib/dnc.ts`, `lib/actions-core.ts` (`addDncManual`, `removeDnc`), `lib/queries.ts` `listDnc`, `leadOnDnc` |
| 6.8 Settings | `lib/settings.ts`, `lib/actions-core.ts`, `lib/queries.ts` `settingsView`, `agents/sync.ts` |
| 7.1 to 7.3 Agent, guardrails | `agents/script-a.md`, `script-b.md`, `variables.ts`, `banned-words.ts`, `lib/qa.ts` |
| 7.4 Tools | `lib/agent-tools.ts`, `app/api/agent-tools/[tool]/route.ts` |
| 7.5 SMS template | `lib/sms.ts` `renderSummarySms` |
| 8 Integrations | `lib/elevenlabs.ts`, `lib/twilio.ts`, `lib/webhooks.ts`, `app/api/webhooks/*`, `lib/sms.ts` (STOP/HELP), `lib/calls.ts` (reconciler, backfill), `lib/cron.ts`, `app/api/cron/*`, `vercel.json` |
| 9 Non-functional | `lib/mask.ts`, `lib/util.ts` (masking, safe logs), `lib/audit.ts`, `lib/rate-limit.ts`, `next.config.mjs` (noindex), `lib/queries.ts` `healthView`, `app/api/health/route.ts` |
| 10 Compliance | `lib/gates.ts` (7 consent, window, holiday), `lib/dnc.ts`, `lib/sms.ts`; deferred: National Registry scrub (stub), recording disclosure in prompts (Phase 2) |
| 11 Phase 2 | `healthView`, `qaDashboard`, `auditLogView` in `lib/queries.ts` |
| 11 Phase 3 | Deferred: A/B report, booking SMS and reminders (cron stub), Google Calendar, multi loan officer |
