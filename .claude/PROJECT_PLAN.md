# Project Plan: LWF "Alex" Outbound Caller

Source of truth: `.claude/SPEC.md`. This plan turns it into build order, concrete choices and acceptance checks.

## 0. Decisions (change only with reason, log in docs/DECISIONS.md)
- Next.js 15 App Router, TypeScript strict, Node runtime for API routes and webhooks (not Edge).
- Postgres (Neon or Vercel Postgres) + Drizzle ORM + drizzle-kit migrations. Postgres is required for row locks, partial unique indexes and transactions.
- Auth: Auth.js (credentials) or Better Auth with email/username + password (argon2/bcrypt), session cookie, roles `admin|operator|viewer`. Middleware protects all routes except `/api/webhooks/*`, `/api/cron/*` (secret), `/api/agent-tools/*` (secret), `/login`.
- UI: Tailwind + shadcn/ui, TanStack Table for lists, date-fns-tz for time.
- Validation: zod everywhere at boundaries. Phone: libphonenumber-js. Spreadsheet: papaparse (csv) + exceljs or xlsx (xlsx).
- Tests: vitest. Playwright for 2 smoke flows (login+RBAC, call-now in TEST).
- Providers: `twilio` SDK; ElevenLabs via REST with a thin typed client in `src/lib/elevenlabs.ts`.
- Pause-ability: every external call goes through a client in `src/lib/` that can be mocked (`MOCK_PROVIDERS=true` for local/test).

## 1. Repo layout
```
src/app/(app)/{page.tsx (Floor),calls,calls/[id],leads,leads/[id],campaigns,calendar,dnc,settings,health,qa}
src/app/login
src/app/api/{webhooks/{twilio-voice,twilio-sms,twilio-sms-status,elevenlabs},agent-tools/[tool],cron/{dispatch,reconcile,backfill,reminders},leads/import,...}
src/db/{schema.ts,index.ts,migrations/}
src/lib/{auth,rbac,phone,gates,dispatcher,calls,sms,booking,availability,dnc,leads-import,settings,audit,elevenlabs,twilio,time,mask,idempotency}.ts
src/agents/{script-a.md,script-b.md,variables.ts,sync.ts}
tests/
docs/DECISIONS.md
vercel.json
.env.example
```

## 2. Environment (.env.example, never commit values)
`DATABASE_URL, AUTH_SECRET, APP_BASE_URL, OUTBOUND_MODE=test|live, DIALER_ENABLED=false, CRON_SECRET, AGENT_TOOL_SECRET, ELEVENLABS_API_KEY, ELEVENLABS_WEBHOOK_SECRET, ELEVENLABS_AGENT_ID_A, ELEVENLABS_AGENT_ID_B, ELEVENLABS_PHONE_NUMBER_ID, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_MESSAGING_SERVICE_SID, TWILIO_FROM_NUMBER, TWILIO_LOOKUP_ENABLED=false, SEED_ADMIN_USER, SEED_ADMIN_PASSWORD`

## 3. Phase 1: Core pilot
Order matters; each step ends with tests.

### Step 1.1 Scaffold + DB + seed
- create-next-app, Tailwind, shadcn, drizzle. Implement every table in spec section 5 (Lead, Campaign, CampaignLead, Call, ToolCall, Sms, Booking, Availability, Holiday, Dnc, Setting, AgentVersion, AuditLog, plus User, Session).
- Constraints: unique `dnc.phoneE164`; partial unique index on `booking(startAt)` where status in (booked,confirmed,moved); unique `toolcall(callId,name,argsHash)`; unique webhook-event table `webhook_event(provider,eventKey)` for idempotency; `call.status` monotonic via update guard; one active call per lead (partial unique index on call(leadId) where status in queued,dialing,ringing,in_progress).
- Seed: admin from env, operator, viewer "tal", default Settings (kill switch ON, mode test, SMS off, window 09:00-20:00, cooldown 24h, stale 3/20 min, concurrency 3, cap e.g. 600 min), US federal holidays for the current and next year, default availability (Mon-Fri 10:00-16:00 PT).
- Verify: migrations apply on empty DB; seed is re-runnable.

### Step 1.2 Auth + RBAC
- Login page, middleware, `requireRole()` helper used in every server action and route handler. Permission matrix exactly as spec section 3 (encode as a table in `rbac.ts` with a test that asserts every cell).
- `X-Robots-Tag: noindex` header and robots.txt disallow.
- Verify: viewer cannot call-now, upload, create campaign, add/delete DNC, toggle settings; operator cannot delete DNC or turn kill switch OFF; admin can.

### Step 1.3 Settings + audit + masking
- Settings service with typed keys; every change writes AuditLog (actor, before, after).
- `mask.ts`: `(310) ***-**42`. "Show numbers" is a server action for admin/operator that writes an audit entry and returns the full number for a single lead.
- Settings UI per spec 6.8. SMS sending toggle refuses to enable unless readiness checks pass (Messaging Service SID set, 10DLC status approved flag set by admin, webhook URLs configured). Outbound mode switch to live requires admin and `OUTBOUND_MODE=live` env, else show why disabled.

### Step 1.4 Lead import
- Upload csv/xlsx (size limit 10 MB). Preview step: auto-map columns (name, phone, address, city, zip, avm, debt, equity, ltv, rate, lender, do-not-mail), user can adjust mapping, then commit.
- Normalize: phone to E.164 (US default), phoneType via Lookup if enabled else `unknown`, firstNames from ownerNames stripping Trust, Family, Living, Revocable, Rlt, Fmtr (and similar entity words, case-insensitive), zip 5 digits, state default CA.
- Dedupe by phoneE164 + normalized address, within file and against DB.
- Validate: equity <= avm; ltv approx totalDebt/avm (tolerance 1%); LTV > 100% -> dataWarnings; invalid phone counted and skipped.
- DNC check: internal DNC now; National Registry scrub hook (`scrubNationalDnc()` stub returns not-checked until Phase 2).
- Report: total rows, added, duplicate, invalid phone, DNC, warnings. Download rejected rows as CSV.
- Verify: unit tests with a fixture file containing duplicates, bad phones, DNC hit, LTV>100%.

### Step 1.5 Availability, holidays, booking
- Slot generator for next N days from Availability rules minus blocks, holidays, active bookings, in America/Los_Angeles, stored UTC.
- `offeredSlots(n=2)` returns the 2 nearest open future slots (min lead time 2h).
- `createBooking()` in a transaction; unique index is the final guard; returns confirmation text ("Thursday, December 3 at 2:00 PM Pacific").
- Calendar page: week + list, statuses open/booked/confirmed/blocked, actions confirm/move/cancel/note/no-show/done, block slot, manual book, edit availability.
- Verify: concurrent double-book test: exactly one wins.

### Step 1.6 Pre-dial gates + dispatcher
- `gates.ts`: pure function `evaluateGates(ctx) -> {ok:true} | {ok:false, skipReason}` implementing the 11 gates of spec 4.1 in order. Each gate has its own unit test (pass and fail). Lead local time uses ZIP/city -> IANA tz (all LA = America/Los_Angeles; fall back to PT).
- TEST mode: deterministic remap `testNumbers[hash(leadId) % n]`; the same number is used for dial and SMS in that call. "Call me" dials only the validated number the user typed.
- Dispatcher (`/api/cron/dispatch`, bearer CRON_SECRET, every minute): load running campaigns, compute free concurrency = max - active non-stale calls, pick pending CampaignLeads (callbacks due first, then FIFO), take a lead lock with `SELECT ... FOR UPDATE SKIP LOCKED`, run gates, create Call row `queued` with an idempotency key, then dial. Skipped leads get `skipReason`.
- Dial: ElevenLabs `POST /v1/convai/twilio/outbound-call` (verify body in current docs) with agent id by variant (A, B, or alternate by attempt count), `to_number`, and dynamic variables from spec 7.1. Save `elevenConversationId` and `twilioCallSid`. Twilio statusCallback set on the number/call as the provider allows.
- "Call now" / "Call me" / seeds use the same gate runner (seeds and Call me skip campaign-only gates but never skip kill switch, DNC, mode).
- Campaign UI (6.5): create form, eligible-lead preview after gates, pause/resume/stop/duplicate, stats, status "Paused - dialer off" when DIALER_ENABLED false.

### Step 1.7 Call lifecycle + webhooks + reconciler
- `/api/webhooks/twilio-voice`: verify `X-Twilio-Signature` (twilio.validateRequest on the exact public URL), map events initiated/ringing/answered/completed to status (never backwards), set answeredAt/endedAt/duration, derive outcome for no_answer/busy/failed/voicemail (AnsweredBy if machine detection on). Return 200 fast; dedupe via `webhook_event`.
- `/api/webhooks/elevenlabs` (post-call): verify HMAC signature header using the raw body (read `await req.text()` before JSON.parse) and timestamp tolerance; ingest transcript (json turns), analysis (summary, outcome, use_case, objection, summary_line, callback_note, mobile_number), recording (fetch audio URL / store reference), set outcome with `outcomeSource` (tool > analysis > twilio), run QA checks (Step 1.9).
- Outcome precedence: booked > removed > callback > text_sent > declined > voicemail > no_answer/busy/wrong_number > failed/timed_out.
- Reconciler (`/api/cron/reconcile`, every 2 min): calls in queued/dialing/ringing > 3 min or in_progress > 20 min -> fetch Twilio call + ElevenLabs conversation; sync final state; if unknown -> `timed_out`. Stale calls excluded from line count.
- Backfill (`/api/cron/backfill`, every 10 min): calls ended with missing recording/transcript -> refetch. Buttons Re-fetch recording / Re-ingest on call detail call the same code.
- `vercel.json` crons for dispatch (`* * * * *`), reconcile (`*/2 * * * *`), backfill (`*/10 * * * *`), reminders (`0 * * * *`). Note: per-minute cron needs Vercel Pro. Record this in docs/DECISIONS.md and fall back to a documented external trigger if on Hobby.

### Step 1.8 Voice agents + tools
- `src/agents/script-a.md`, `script-b.md`: system prompts following spec 7.2 and 7.3 (AI disclosure first line, max 2 pushes, no rates, no AVM/equity/lender read-out, banned-words list in `src/agents/banned-words.ts`, voicemail branch without financial info, objections table).
- `sync.ts`: script that creates/updates the ElevenLabs agents via API (prompt, first message, tools as webhook tools pointing at `/api/agent-tools/<name>` with `AGENT_TOOL_SECRET` header, post-call webhook, analysis fields), computes `promptHash`, inserts an `AgentVersion` row and marks it active. Run via `pnpm agents:sync`. Admin-only UI to view versions (Settings 6.8).
- Tools (spec 7.4) in `/api/agent-tools/[tool]`: authenticate secret; resolve call by conversation id; idempotent by `conversationId+tool+argsHash` (return stored result on repeat); log ToolCall.
  - `capture_mobile_number`: validate US 10 digits, store `mobileCaptured`, return last 4 for read-back.
  - `send_sms_summary`: SMS template from spec 7.5; if SMS sending disabled -> status `logged_only`; TEST -> the call's test number; only if the caller consented in the call (tool is only exposed in Script A flow after permission step).
  - `book_appointment`: slot must be one of the offered slots; transaction; on conflict return the next 2 slots.
  - `schedule_callback`: sets `nextCallAt` (parse in PT), outcome callback.
  - `add_to_dnc`: Dnc row reason agent_request, lead suppressed, outcome removed.
  - `end_call`: records reason, ends call.

### Step 1.9 Guardrail QA
- After each call, `qaChecks` = `{max_two_pushes, no_rates_quoted, identified_as_ai, banned_words_absent}` using deterministic checks on the transcript (regex for rates/percent+APR, banned words, "AI" disclosure in first agent turn) plus optional ElevenLabs analysis criteria. Store pass/fail with evidence snippet.

### Step 1.10 Screens
Floor, Calls, Call detail, Leads (+ detail), Campaigns, Calendar, DNC, Settings per spec section 6. Floor polls (SWR 5s) `/api/floor`. Exclude seeded calls by default. Calls page has CSV export (server-side, masked numbers).

### Step 1.11 SMS framework
- `sms.ts` send via Messaging Service; status callback webhook updates Sms.status; inbound webhook: STOP/STOPALL/UNSUBSCRIBE/CANCEL/END/QUIT -> Dnc (reason sms_stop) + suppressed, HELP -> help reply. Twilio signature verified.

### Phase 1 acceptance
- `pnpm typecheck && pnpm lint && pnpm test` green.
- With MOCK_PROVIDERS: import fixture, create campaign, run dispatcher, simulate webhooks and tool calls, see Booked on Floor and Calendar, STOP adds DNC.
- RBAC matrix test passes. Kill switch ON blocks every dial path.

## 4. Phase 2: Go-live
- Consent: `consent`, `consentSource`, `consentAt` required to toggle on; LIVE gate 7 enforced; import can carry consent columns.
- National DNC Registry scrub: pluggable provider interface (`scrubNationalDnc(numbers)`), run on import and again before dial if last scrub older than 31 days; store `dncScrubbedAt` on lead. Needs the user's registry subscription (SAN); build the interface plus a CSV-upload fallback for scrub results.
- Recording disclosure added to opener in both scripts when recording is on (re-sync agents, new AgentVersion).
- Call window by lead local timezone; holidays table enforced (done in gates, add edge tests: DST change, 19:59 vs 20:00).
- `/health`: last webhook times per provider, stale call count, errors 24h, cron last-run times. Alert (email or Slack webhook via env) when no Twilio/ElevenLabs webhook for > 10 min while calls are active.
- Audit log viewer (admin).
- `/qa` dashboard: pass rate per guardrail by variant and agent version, drill-down to failing calls.
- Acceptance: LIVE toggle impossible without both layers; consent-less lead never dials in LIVE (test); health alert fires in test.

## 5. Phase 3: Scale
- A/B report: answer rate, text-sent rate, booking rate by variant and agent version, date filter, CSV export.
- Booking lifecycle: confirmation SMS on booking, reminders 24h and 1h (cron hourly plus a dedupe flag per reminder), reschedule, no-show marking, reschedule SMS.
- Google Calendar sync for Tal: OAuth, create/update/delete events for bookings, import busy times as blocked availability (two-way, with `externalEventId`).
- Callback queue: prioritize leads with due `nextCallAt`; UI list.
- Multi loan officer: `LoanOfficer` table, availability and bookings per officer, `lo_name` variable, routing rule (round robin or by ZIP).
- Acceptance: tests for each cron job idempotency; reports reconcile with raw Call counts.

## 6. Pre-build checklist for the human (not for Claude)
1. Create ElevenLabs agents A and B (or let `agents:sync` create them), get API key, webhook secret, and attach a Twilio number.
2. Twilio: account, US number, Messaging Service, start 10DLC registration now (can take days), enable Voice webhooks.
3. Vercel project (Pro for 1-minute cron), Postgres, env vars set.
4. Team test phone numbers, Tal's availability in Pacific time, a sample lead file.
5. Change the Basic-auth/Deployment Protection setting on the Vercel project if the app's own login should be reachable.

## 7. Definition of done
Every spec section maps to code or a documented deferral. Create `docs/SPEC_COVERAGE.md` listing each spec section number and the file(s) that implement it.
