# Decisions

1. **Auth: jose + argon2 cookie session instead of Auth.js.** Credentials only, three fixed roles, no OAuth. A signed HS256 JWT in an httpOnly, SameSite=Lax (Secure in production) cookie, 12 h. Middleware checks only the signature; every action re-checks the role via `requirePerm` / `guard`. Less moving parts than Auth.js and works on the Node runtime. Role changes apply at next login.
2. **Login throttle is DB-backed** (`rate_limit` table, only failures counted: 5 per user and 20 per IP per 15 min, success clears the user key). In-memory limits do not work across serverless instances.
3. **One Next.js project on Vercel, no separate backend.** Vercel hosts no long-running server; webhooks, cron and tools are route handlers, with Postgres as the only state. All providers sit behind `src/lib/{elevenlabs,twilio}.ts` (`MOCK_PROVIDERS=true` = deterministic fakes).
4. **Cron: per-minute schedules need Vercel Pro.** Hobby only allows daily crons. If the project is on Hobby, call `/api/cron/dispatch` (GET, `Authorization: Bearer $CRON_SECRET`) every minute and `reconcile` every 2 min from an external scheduler (cron-job.org, GitHub Actions, Upstash QStash). Routes are idempotent and guarded by `pg_try_advisory_lock`, so double firing is safe. Crons run on production deployments only.
5. **Seed data:** AVM and equity are rounded values from the pilot site; the lender is absent in the source, so it stays null. Seed leads are synthetic and test-only.
6. **Dial reservation:** one transaction takes a global advisory lock (capacity), locks the lead `FOR UPDATE SKIP LOCKED`, inserts the call with a unique idempotency key and updates lead and campaign-lead. A repeated key never dials again (the owner of the reservation dials); stuck `queued` rows are closed by the reconciler.
7. **Gate details where the spec is silent:** Call now runs all gates except `DIALER_ENABLED` (spec 6.4), including cooldown, also in TEST. Call me runs kill switch, mode, DNC, busy and capacity only (it dials a number the user typed). Seeds are agent-to-agent simulations and use no phone line (kill switch, DNC, busy still apply). A due callback bypasses cooldown only. Unknown kill switch = ON (fail closed). SMS is logged only, never sent, while the kill switch is ON.
8. **Lead consent/suppressed defaults** follow the import skill: `consent=false, approved=false, suppressed=false`. DNC hits on import are rejected rows (counted, in the rejected CSV), not stored.
9. **Tool idempotency:** a successful tool result is final and returned on repeat; a refusal (`ok:false`, for example "no mobile yet") re-runs on identical args, because argument-less tools such as `send_sms_summary` would otherwise be stuck. Only successful tools advance the Floor progress bar.
10. **SMS idempotency** is a unique `sms.idempotency_key`; the row is claimed before the provider call.
11. **Twilio statusCallback:** ElevenLabs' outbound-call API does not expose a per-call statusCallback. The Twilio voice webhook is implemented and verified, but the number's status callback must be set in the Twilio console. Without it the ElevenLabs post-call webhook and the reconciler close calls. Verify the outbound-call body against current docs before first LIVE use.
12. **New permissions beyond spec section 3** (spec silent, admin + operator unless noted): `health_view`, `qa_view`, `calls_manage` (re-ingest, re-fetch recording), `audit_view` (admin only), `show_numbers`.
13. **Masking:** read models return `(818) ···-87` style values only; audit rows and settings audit values are masked at write; call analysis/transcripts/QA evidence are masked at read. Full numbers only via `showNumber` (audited).
14. **National DNC Registry scrub** is a stub (`scrubNationalDnc`, reports "not checked") until the SAN subscription exists (Phase 2).
15. **Test calls:** `call_me` calls can create real bookings in the shared calendar if the tester books; cancel them in the Calendar. Open for Vincent.
16. **Reminders cron** is a counting stub (SMS reminders are Phase 3), so it is idempotent by construction.
17. **Dev tooling:** TypeScript pinned to 5.9 (7.x broke next build/lint). ESLint `no-explicit-any` is disabled in five files that read untyped provider JSON.
18. **Self-service password change** (`/account`, any role). Current password must verify; only failures count: 5 per user per 15 min (`pwchange:user:<id>`), success clears. Audit `user.password_change` stores a note only, never a password or hash.
    - **Limitation:** JWTs are stateless, so other sessions of the same user stay valid until they expire (max 12 h). The caller gets a fresh cookie.
19. **Demo seeds** moved off the removed `simulate-conversation` (HTTP 410 since 2026-10-31) to simulation tests: one reusable `alex-seed-<persona>` test (find by name, PUT current variables), `run-tests`, poll `test-invocations/{id}` (45 s cap under the 60 s function limit; timeout marks the seed failed). Tools are mocked.
    - **Limitation:** a run has no conversation id or analysis, so the id is `sim_<test_run_id>` and the outcome comes from the persona when the evaluation succeeds.
20. **Reconnect redesign, phase 1 (shell):**
    - Brand is Reconnect by ReStructure AI; "Alex" removed from UI text. Cookie `alex_session` kept (renaming signs everyone out).
    - Light theme only; dark theme and its toggle removed.
    - Tokens `--rc-*` (`src/styles/tokens.css`); legacy CSS vars map onto them until each page is redesigned.
    - Bell shows no unread dot (no notification feed yet). Help & support is a placeholder. Preferences/Notifications in the account menu are disabled.
    - `/queue` is an interim page (pending count only) until phase 4. Floor "Test Reconnect on your phone" card stays until phase 5.

21. **Reconnect redesign, phase 2 (shared components):**
    - UI kit in `src/components/rc/`; internal demo page `/ui-kit` (any signed-in role, not in the sidebar, made-up data only). `/api/ui-kit/tone` serves a synthetic WAV for the player demo.
    - Drawers and side panels live in the URL (`?panel=<name>&id=<id>`, `src/lib/panel-url.ts`), so Back closes them and links can be shared.
    - `furthest_step` and step times are computed on read (`src/lib/steps.ts`), no new column: no migration to run before deploy. Revisit if the campaign funnel (phase 7) needs it in SQL.
    - Permission step time is an estimate (homeowner "yes" after the agent asks to text, else 10 s before the number); the player marks it with `~`.
    - Waveform peaks are decoded in the browser only after the user presses play or seeks; before that a stable placeholder shape is shown.

22. **Reconnect redesign, phase 3 (Sign in):**
    - Username + password only (email/code tab not built). "Forgot?" and "No account?" are plain text: an admin resets passwords (`users:set-password`) and creates users.
    - "Keep me signed in" (default on) = 12 h cookie; off = browser-session cookie. The JWT still expires after 12 h.
    - The illustration's booking toast is static copy with no names; nothing from the DB is shown before sign-in.
    - Two columns from 1100 px (where the handoff's flex-wrap stacks); below that a short dark band with logo + headline, no illustration.

23. **Reconnect redesign, phase 4 (Calls + Call detail):**
    - Calls URL params follow the handoff: `outcome, source, script, qa=fail, q, page, panel/id`. Date: `range=today|7d|30d|all` (default 7 days) or `from`/`to` (PT days). Old `variant=`/`qaFail=1` links still work. Mode and Seeded filters removed; seeded demo calls stay hidden.
    - Search matches homeowner name, city, or 4+ digits of the lead's number (server side; numbers stay masked in the UI).
    - "Next step" is computed on read (`src/lib/next-step.ts`). The lead's current plan (next call time, status) is shown only on that lead's latest call; older calls get a generic line.
    - Phones (< 900 px): no side panel; a row opens Call detail.
    - Call detail second menu = latest call per homeowner, last 7 days + live calls. Needs you = booking to confirm, call back due, or a failed QA check. Rendered through the `@second` parallel route in the app layout (hidden under 1100 px; collapse saved per screen).
    - Move booking (Call detail) offers open slots for the next 14 days. Re-fetch recording moved to the ⋯ menu.
    - Drawers render in a portal on `<body>` (the page-rise animation otherwise traps `position: fixed` inside the main panel).
    - Failed login: throttle check and password check run in parallel; one query checks both limits and one insert records the failure (was 2 queries + 2 locked transactions).

24. **Reconnect redesign, phase 5 (Floor):**
    - Read models in `src/lib/read-floor.ts`; `floorView` = old `floorSnapshot` payload + new blocks, so `/api/floor` only grew. Poll every 3 s (visible tab).
    - Queue preview = dispatcher's query and order (due callbacks, then FIFO) + its lead-level gates (DNC, suppressed, consent in LIVE, busy, attempts/cooldown, landline + script A). Global gates only move the ETA: `start + position / maxConcurrent × avg call length (7 days, dial to hang-up; 90 s fallback)`; start = now or the next calling-hours opening; no ETA while kill switch / dialer off / paused. Try = `lead.attempts + 1`.
    - Pause/Resume: new setting `dialerPaused` (key/value table, no migration). Stops the dispatcher only; Call now / Call me still work. Permission `campaign_manage` (admin, operator), audited via `setSetting`.
    - End call: `calls_manage`, Twilio `calls(sid).update({status: "completed"})` (mock records it), `call.endedBy = "operator"`, audit `call.end`. The tile shows "Ending…" until the status webhook (or reconciler) ends the call. Calls without a Twilio SID yet cannot be ended.
    - Listen in / Hand to Tal: shown disabled ("Not available yet"); need a provider spike. No live transcript: it only arrives after the call, so the live panel/drawer shows step + timer and says so.
    - "Line n" = order of start among calls holding a line (DB has no line concept).
    - System drawer: 5 items with the last signal time (no latency). Phone lines/Voice agent warn only when a call is live and neither Twilio nor ElevenLabs was heard for 10 min (ElevenLabs reports at call end). Calendar is internal (last booking); Lead sync = last upload.
    - Callback drawer: 4 slot chips (quarter hour, 30 min apart, inside calling hours); Schedule sets `lead.status = callback, next_call_at` (`leads_manage`, audit `lead.callback`). Queued panel Skip sets `campaign_lead.state = skipped, skip_reason = manual` (`campaign_manage`, audit `campaign.skip_lead`); `/queue` can reuse `src/lib/floor-ops.ts`.
    - New call drawer = the old "Test Reconnect on your phone" form (`callMeAction`): dials only the typed number; no homeowner search.

25. **Reconnect redesign, phase 6 (Calendar, Edit availability, Tal mobile):**
    - Calendar URL: `view=day|week|list` (default week), `date=yyyy-mm-dd` (PT anchor; week starts Monday), `panel=booking|slot|rule|block&id=`. Rows 8 AM–6 PM, widened to fit events. Past open slots are hidden; cancelled bookings only show in List.
    - Grid colors follow the screenshot/reference HTML (booked = amber solid, confirmed = green), not the handoff table text (amber dashed / ink).
    - Booking drawer keeps the old calendar's extras: Mark done, note, Open lead. Open slots open a drawer to book by hand or block; blocked ranges open a drawer (one-date block: Remove; weekly: link to Edit availability). "Block time" = one-date blocked rule.
    - Edit availability: the grid shows weekday rules only (a cell is open when `generateSlots` would offer that start). Painting a weekday rewrites that weekday's open rules as half-hour runs and trims weekday blocks under painted cells; unchanged rules keep their ids. Rules with :15/:45 edges become half-hour aligned once their weekday is painted. Dated rules are edited in the list only.
    - Save = one batch (`saveAvailabilityBatch`: delete ids + insert rules, one transaction, one `availability.batch` audit row). Rule removal and Add rule are part of the batch. Call length and the holiday rule are read-only (no settings exist); no buffer/min-notice line.
    - `/tal` sits outside the app shell, every role can view it (`view`). Booking actions need `booking_manage` (viewer has it). The Call button reveals the number (`mobile_captured`, else the lead phone) through `showBookingNumber`, `show_numbers` only, audited `booking.show_number`; viewer sees the masked number and a disabled button. Listen plays the call recording (`recordings`).
    - New read models in `src/lib/read-calendar.ts`; grid math is pure in `src/lib/availability-grid.ts`. `calendar-grid.tsx` removed; `calendarData` kept (Call detail Move + tests use it).

26. **Reconnect redesign, phase 7 (Leads, Lead detail, Calls to make, Campaigns):**
    - Lead eligibility (`src/lib/read-leads.ts`): first match wins, in order Do not call, Suppressed, Landline, No consent, Max attempts, Cooldown. "Blocked" covers the first five. Cooldown counts as Callable (it clears by itself). The SQL `BLOCKED_SQL` mirrors the JS rule, and a test keeps them in step.
    - Bulk bar: only Suppress and Add to DNC (existing per-lead functions, max 200 per call, each audited). "Add to campaign" is hidden because there is no backend for it yet.
    - Notes stay one shared field (`lead.notes`); there is no note history and no migration.
    - Upload Review step: the preview now returns skipped rows (row number, name and reason, never numbers). `mode=skipped` on `/api/leads/import` downloads them as CSV without saving anything.
    - Calls to make (`src/lib/read-queue.ts`): pending rows of running campaigns in dispatcher order, with lead gates checked. Rows that would be skipped show as "Will skip · reason". Times are estimates (`~`): lines × average call length over 7 days (+1 min, 2–15 min, default 6), inside the calling window. When the dialer is off or the kill switch is on, the page shows "paused" and gives no estimate. Self-contained; merge with phase 5's `queuePreview` later.
    - Skip (operator/admin): new `skipCampaignLead` sets a pending row to `skipped` (`manual_skip`) and writes an audit entry.
    - Campaign "pattern" note needs both scripts and a gap over 10 points in text-sent rate per answered call; under 30 answered calls it is marked early.

27. **Reconnect redesign, phase 8 (Do not call, Settings, Health, QA checks, Account):**
    - **Switch to live needs the typed word on the server:** `setMode(s, "live", confirm)` refuses unless `confirm` is `LIVE` (before the env check; role and `OUTBOUND_MODE=live` checks unchanged). Back to test needs no word. The Live… button is disabled until the env layer is live.
    - DNC removal: unchanged server rule (admin, reason ≥ 3 chars, audited with `removalReason`); the modal only mirrors it. The audit log shows the reason. Matching leads stay suppressed (copy says so).
    - DNC "Added by": `agent` → Reconnect, empty/`system` → System, else the username. Export CSV has masked numbers only.
    - Ready-for-live checklist is informational and built from data only: consent on callable leads, DNC (national registry not connected → never done), callback number + links, active agent for A and B, 10DLC, `OUTBOUND_MODE` env. It does not gate the switch.
    - Agent / Integrations / Team are read-only. Team user list is admin only; the permission matrix is generated from `MATRIX`, third role shown as raw `viewer`. 10DLC shows approved / not approved only (no carrier step data). Script-test last result = latest seed call per persona lead.
    - Health: heartbeat (48 half hours), last 10 cron runs, next-run countdown from `vercel.json` intervals, hourly errors are computed on read. Audit log moved into Health `#audit` with category chips (Settings, Campaigns, Do not call, Users, Agent) and CSV (admin only).
    - QA: range Last 7 / 30 days / All (default 7 days); "All 4 pass" trend is per PT day.
    - Account: "Password changed" = the caller's own latest `user.password_change` audit row. Password rules/strength are a shared pure module (`lib/password-rules.ts`); server limits unchanged.

28. **Reconnect redesign, phase 9 (polish) and merge of phases 5–8:**
    - Floor Skip reuses Calls to make Skip (`skipCampaignLead`, reason `manual_skip`). Floor queue tiles and /queue still use separate read models (`queuePreview`, `read-queue.ts`); merge later.
    - New permission `booking_call_number` (admin, operator, viewer): Tal can call a booked homeowner from /tal; audited with the masked number. `show_numbers` unchanged.
    - App `loading.tsx`, `error.tsx` (no stack or data shown), root `not-found.tsx`. Pages that call `notFound()` after streaming return 200 with the 404 view.
    - Contrast: `--rc-text-faint` #8A8780 → #726F68 (4.5:1 on canvas). Table scroll areas are focusable regions; sidebar search has a focus ring. axe WCAG 2 AA clean on 16 screens.
    - Sidebar starts collapsed under 1100 px when no saved choice; header clock hidden under 1024 px.
    - `e2e/smoke.py` covers every screen incl. /queue, /calendar/availability, /tal, /account, 404.
