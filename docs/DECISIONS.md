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
    - Calls URL params follow the handoff: `outcome, source, script, qa=fail, q, page, panel/id`. Date: `range=today|7d|30d|all` (default 7 days) or `from`/`to` (PT days). Old `variant=`/`qaFail=1` links still work. Seeded (`seeded=1`, hidden by default) and Mode (`mode=test|live`) filters are back (decision 29); seeded demo calls stay hidden by default.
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

29. **Spec-gap fixes (backend safety):**
    - **Take me off:** `finalizeCall` puts the number on DNC (`agent_request`, lead `removed`, pending rows skipped in every campaign) whenever the final outcome is `removed`, even if the tool never ran. Idempotent with `add_to_dnc`. Call me and seed leads are left alone.
    - **Closed leads:** gate 6 also refuses `lead.status = booked` (`already_booked`) and `removed` (`lead_removed`), for campaign and Call now; both are permanent skips. Call me and seed ignore the status (the demo lead turns `booked` when a tester books).
    - **Tool callback:** `schedule_callback` refuses (`not_allowed`) when the lead is booked, removed or suppressed, same as the Floor callback; row-locked.
    - **Analysis "booked":** accepted only with a Booking row for that call (seeds exempt). Otherwise the outcome becomes `callback` (lead stays callable, no nextCallAt) and `analysis.outcome_unverified = "booked"` is stored for review. Chosen over `declined` because declined is terminal.
    - **Dial errors (`classifyDialError`):** HTTP 429 and 5xx = `provider_unavailable`: reservation released (attempt and cooldown restored), the tick stops after the first one, next tick retries (about 1 min backoff). A 5xx that actually started a call would be dialed twice; accepted as the safer side for the homeowner's cooldown. Timeout or cut connection = call row stays `dialing` with no conversation id (holds the line and the lead, attempt used). The dial sends `call_ref` (our call id) as a dynamic variable; the post-call webhook adopts the call by it. Otherwise the reconciler closes it as `timed_out`. Tools cannot find such a call during the conversation (no conversation id yet). Other 4xx and unknown errors stay permanent (`failed`).
    - **Callbacks without a campaign:** the dispatcher also dials leads with `status = callback` and a due `next_call_at` that have no pending row in a running campaign (Call now, paused or stopped campaign), first in the tick, through all gates, with `campaign_id = null`. Demo leads are excluded. A callback that fails a permanent gate (DNC, landline script A, no consent) sets the lead to `exhausted` so it cannot block the queue.
    - **Rejected-rows CSV** (also the stored copy): every phone-like value in every column is masked (`(818) ···-0113`). Trade-off: the file can no longer be re-uploaded as is; short invalid numbers (under 10 digits) stay readable so they can be fixed.
    - **Holidays:** `holidayRows` = holiday table plus the federal rule (this year and next, incl. observed dates), used by the gate, slots, calendar, Floor and queue. No yearly seed needed; the table still works and wins on the same date.
    - **Opt-out:** keywords STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, REVOKE, OPTOUT ignoring case, spaces and punctuation. Free text counts only for clear phrases: "stop/quit/cease texting|calling|messaging|contacting|sending ...", "don't text|call|contact me", "take/remove me off/from", "opt out", "unsubscribe", "revoke ... consent", or a bare "please stop". Wide on purpose (a wrongful opt-out costs one lead, a missed one costs a TCPA claim), for example "don't call me back tomorrow" also opts out. Free-text opt-out messages are stored as `[opt-out message]`, not verbatim. HELP and INFO unchanged.
    - **Demo lead city** is "Calabasas" (was "Test", which Alex read out); an existing Call me lead is corrected on its next use.

30. **QA backlog fixes (second pass):**
    - **Prompts (need `pnpm agents:sync` to take effect):** both scripts now carry: add_to_dnc retried once and never confirmed on failure; one short reply to off-topic or price questions then back to the last step once; stop after two declined offers and after two rate answers; capture_mobile_number only with exactly 10 spoken digits, at most two asks, US numbers only; English only (say it once); schedule_callback sends Pacific local time without offset, 9 AM to 8 PM, only confirmed after the tool says ok; no "Tal will call" unless the tool returned ok; tool failures are never reported as success and only the callback number is read; no product explanations beyond the script; goodbye is one sentence and no "Before you go"; voicemail message exactly once; a "Hello" during the greeting gets the full opener once. Brand stays "Reconnect" (waiting for Vincent).
    - **Script B no longer promises a confirmation text** (safest option, there is no such SMS). This departs from the spec line "ask for a number to send the confirmation"; the number is still collected. Revisit when Vincent decides (build the SMS, or keep dropped).
    - **Callback validation (tool and Floor share `callbackTimeProblem`):** inside the Settings calling window (PT) and not on a holiday. A time without a zone is Pacific (DST covered by tests).
    - **book_appointment:** for the agent, the slot must be at least 2 hours and at most 7 days away when the booking is created; offered slots use the same 7-day horizon. Staff booking by hand is not limited.
    - **capture_mobile_number:** unchanged rule (10 US digits, optional leading 1); the zod floor on length was removed so the refusal message (ask again for the whole number, US only) is reached for short input too.
    - **QA checks:** `identified_as_ai` passes if either of the first two agent turns discloses. `no_rates_quoted` also catches rates spoken in words ("six and a half percent", "rate of seven percent", "APR seven").
    - **Masking:** `maskPhonesInText` masks digit runs of 7 or more with common separators (spaces, dots, dashes, parentheses, `818/555/5004`), numbers read digit by digit as words (7+ words), and keeps dates, times, UUIDs and short numbers. 7 to 9 digits become `···`. `maskPhone` keeps country code and last four for non-US numbers written with spaces. The skipped/rejected CSV, transcript, analysis and audit use the same function. Transcripts stay unmasked in the database (QA needs them); masking is at read time.
    - **Dialer gate:** campaign and Call now skip a lead whose number is not E.164 (`invalid_phone`, permanent), in preview and at dial time. Call me and seed are unaffected.
    - **Import:** a value out of range (money above 1e11, year outside 1000 to 2200, LTV above 10000, rate above 100) rejects that row only (`invalid_value`, new `invalidValue` count); K, M, B suffixes parse; negative AVM, debt or rate is dropped with `negative_value`; state names become codes, unknown text keeps CA with `unknown_state`; a corrupt .xlsx is a 400 `unreadable_file`.
    - **Leads tabs follow the dispatcher:** booked and attempts at the cap are Blocked; no consent only blocks when the app is effectively LIVE (like gate 7); landline stays Blocked (cell-only campaigns are the default). Booked leads show only in the Booked group of the menu. Cooldown still counts as Callable.
    - **Settings:** links must be http/https; invalid fields read as one sentence; the team test list cannot be emptied (an empty list makes TEST mode unable to call).
    - **Smaller:** availability rules validated before the database (real date, minutes, weekday); blank password refused; permission before lookup for the lead DNC action; Call now twice in a minute says so; DNC duplicate and bad number wording; unknown campaign op refused; search escapes `%` and `_` and finds ZIP; page past the end shows the last page; Floor Call backs hide suppressed leads; Campaigns show Paused when the dialer is paused; audit filter has Leads, and flag changes and number reveals read in words (never the number); recording supports Range (206/416, Accept-Ranges); "A books N% more" uses booked/calls; Health says "No active alerts" (not "All clear") when errors exist.
    - **Not done:** B-06 (HTTP 404 for detail pages: the loading boundary streams before `notFound()`; fixing needs a route restructure), B-14 (needs a definition of "same period"), B-16 (needs measurement), Q2 (needs a real call after `agents:sync`).
    - **No migration.** No schema change.

31. **QA backlog fixes (third pass):**
    - **Prompts (need `pnpm agents:sync`):** hard rules win over the flow and a tool message is followed; tool-failure rule has an exception for `invalid_number`, `invalid_time`, `slot_taken`, `slot_not_offered`, `not_allowed` (ask again or offer what the tool says), the callback number is read only for a real failure and only when not empty; one Limits rule (clear stop > two declined offers > number asks are separate and not offers > two rate answers) and one retry rule (each question at most twice); the "never say" rule is about the homeowner's own figures so the Hook's "a lot of equity" is allowed; FIRST MESSAGE already did the opener, only an interrupted greeting gets the full opener once; no fixed callback hours in prompt or tool text (the server message uses the Settings window); empty slots: never invent, ask for a callback time, else end politely; empty callback number: never invent one; banned phrases (all of `BANNED_WORDS`) are listed in one prompt line (tests exempt that line); variant and test call are reporting only; voicemail logs the end then hangs up. A/B merge into one frame not done.
    - **Neutral wording when no text went out:** `send_sms_summary` with `textSent: false` and `links_not_configured` now say "Say only: I've noted that" and promise nothing (was "our team will text them shortly"). The DNC failure sample no longer says "our team will look into it".
    - **QA:** `no_rates_quoted` also catches spoken numbers before % / percent / APR / interest ("six and a half % interest", "five and three quarters percent") and any `%` with up to three digits ("100% free call"); plain numbers and times are not caught. `banned_words_absent` also lists guarantees, guaranteeing, no risks.
    - **Leads tabs:** a lead whose phone is not E.164 (`+123`) is Blocked ("Bad number"), same `VALID_E164` as dispatcher gate 5.
    - **Campaigns:** leads that fail a permanent lead-level gate (suppressed, DNC, landline, invalid phone, ...) enter the campaign as `skipped` with the reason, so "Can be called", Queued and the queue equal the preview. Effect: stopping a campaign only marks the really pending rows `campaign_stopped`.
    - **Call me twice in a minute with the kill switch ON** answers "Kill switch is on", not "just placed" (the dedupe hit now comes after that check).
    - **Availability rules:** impossible date reads "Invalid date"; times read "Start time must be 00:00 to 23:59" and "End time must be 00:00 to 24:00".
    - **Import:** `.txt` is refused like `.pdf` ("Use a .csv or .xlsx file"); "no 1st rate" warns only when the file has a rate column.
    - **UI:** Script tests Run is disabled with a reason without `call_now`; DNC Remove already disabled as "Admin only"; DNC duplicate wording already done earlier; cancelled booking has no Move button; booking Note is shown as text; security headers `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (no full CSP: Next inline scripts).
    - **Stuck "Ending...":** a call with no Twilio sid and no conversation id after 60 s, or one the operator asked to end more than 60 s ago, is stale; the reconciler asks both providers once and closes it (no ids: outcome `failed`; otherwise `timed_out`), never a call a provider still reports live. Operator End now asks the providers right away (`reconcileCall`) instead of waiting. A real in-progress call keeps the 20 min limit. Floor shows "Ending" for 60 s at most. Risk: a dial that timed out client-side and truly started a call now loses its line after 60 s (was 3 min); the webhook can still adopt it by `call_ref`.
    - **ElevenLabs credits:** a refused dial classified as quota (HTTP 402, or `quota_exceeded` / insufficient credits in the error body; body is read for the decision only, never stored or logged) stops the tick with `provider_quota`, releases the reservation (no attempt or cooldown used, no failed call row) and is remembered. The read-only `GET /v1/user/subscription` runs in the reconcile cron every 15 min (every minute while out) and on Health "Run checks now"; result cached in the `elevenCredits` setting (no audit rows, no key). A key that cannot read the plan is "unknown": no alert, no block. Only a fresh read of 100% blocks dialing up front; a refusal alone shows the alert for 1 h but does not block (a top-up works on the next try). Health row, alert (warn at 80%, critical at 100%, never "All clear"), red/amber shell banner. Call me, Call now and seed say "ElevenLabs credits are used up. Top up in your ElevenLabs account, then try again." A call that fails for credits afterwards (conversation failed with a quota termination reason) gets `analysis.failure_reason = provider_quota` and a summary line. The bell stays a static button (needs a notifications store).
    - **No migration.** `elevenCredits` lives in the existing `setting` table.

## Bell, quick search, 404, query load

- **404:** `loading.tsx` streams a 200 before a page can call `notFound()`. The app layout now checks detail URLs (`/leads|calls|campaigns/<id>`) before anything streams (middleware passes the path in `x-pathname`; a non-uuid or unknown id is a 404; a DB error is not). Unknown URLs hit a root `[...rest]` page that calls `notFound()`. The 404 page shows without the sidebar.
- **Bell:** list is built by `buildNotices` from `shellView` and `healthView` (credits come from the Health alerts F2 added). The count is the number of current items; there is no read/unread state, so an item stays until its cause is gone. Viewer sees only kill switch, held texts and due call backs (no Health access).
- **Quick search:** `GET /api/search?q=` (any signed-in role), 2 to 60 chars, max 8 hits (3 pages, 4 leads, 2 calls, spare room filled). Leads by name, address, city, ZIP (5 digits) and last digits; calls by homeowner name. Seeded and call-me rows are left out, phones are masked, Health and QA pages only for roles that may open them.
- **Query load:** shell and Health numbers are cached 8 s in the process and cleared after every server action; dialing gates never use this cache. Floor polls every 3 s only while a call is live, else every 10 s. New indexes: `call(created_at)`, `call(lead_id)`, `lead(status, next_call_at)` (migration 0005).

## Layout, accessibility, stat windows

- **B-14 cause:** not a miscount, different windows under similar labels. Settings booked rate = finished, non-seeded calls in the last 30 days; Calls = PT calendar days of the chosen range (default 7), and its per-script denominator also counted in-progress calls. Minutes = calendar month, all modes, seeded excluded. Both screens now print the window beside the number; Calls per-script rate counts finished calls only (same definition as Settings). Floor "Booked · 7 days" was already labelled.
- **Leads at 1280/1366:** columns capped (homeowner, value, eligibility) so the table fits; Call cell is `sticky right-0` as a fallback, so it never leaves the viewport. No page-level horizontal scroll.
- **Skip link and landmarks:** "Skip to content" first in the app shell, targets `main#main-content`; `/tal` is wrapped in `main`.
- **Tap targets:** 44 px minimum below `md` for buttons, chips, segments, switches, Show, Call script radios, banner links, menu button. Desktop sizes unchanged. Not changed: text inputs (36 px), inline links inside sentences, calendar time-grid blocks (30-minute slots, a 44 px height would break the grid).
- **Save errors:** availability editor uses `role="alert"` when a save fails.
- **Tap targets, second look (R2):** the notification bell (32 px), the Script A/B radios in Script tests (24 px) and the play button (38 px) were still under 44 px at 390 px; they are now `max-md:` 44 px. Still under 44 px on purpose: selects and text inputs, inline links, calendar slot buttons.

## Call one by one (bulk call) and pace (2026-11-30)
- "Call one by one" (Leads bulk bar) = a campaign of kind `selection`: leads picked on Leads (or every lead matching the Leads filters), max 2,000. Booked/removed left out; same lead-level gates and preview as ZIP/city campaigns. Duplicate keeps the same leads.
- Pace per campaign: `max_lines` (lines held at once) and `max_per_minute` (dials started in any 60 s). Null = no own limit. System Max concurrent always caps the total. Dispatcher skips a paced campaign's lead this tick (`paced` count) and moves on, so other campaigns can use free lines. Pace edits are audited and apply on the next tick.
- Capacity (Campaigns page, campaign detail, Floor "x of y lines"): lines, blockers, minutes and credits left, ElevenLabs plan tier, provider busy refusals (429/5xx, last 24 h, setting `providerBusy`), finish estimate = remaining leads once, avg slot of 7 days, calling hours only. No plan concurrency table is hard-coded: ElevenLabs does not return it, so busy refusals are the signal to lower Max concurrent.
- A lead in two running campaigns shows once in the Floor queue (it is dialed once).

## Natural voice and sales script (2026-12-01)

Cause (61 s test-call recording): 0.7 to 1.3 s of dead air before every reply and one 4.3 s stall; the agent parroted a prompt instruction ("it's really just an idea worth a short conversation, nothing more"); it asked the homeowner to read out their own number while dialing that very number; "Tal Topel" came out as one word; the sync sent only a voice id, so TTS model, LLM, turn-taking and ambience were platform defaults.

- `AGENT_TUNING` (`lib/elevenlabs.ts`) goes with every sync and is part of the version hash: TTS `eleven_v4_turbo` with expressive mode and ElevenLabs number normalisation; `speculative_turn` on, `turn_timeout` 6 s, soft-timeout filler "Mm-hm..." after 3 s; background preset `office2` at volume 0.08; temperature 0.4. Audio formats stay default (the Twilio integration configures the number). Field names read from the agents create schema on 2026-12-01.
- LLM: `ELEVENLABS_LLM`, default `gpt-6-luna` (the prompting guide's starting point); `deepseek-v41-flash` or `gemini-3.5-flash-lite` for the lowest latency. Sent as `agent.prompt.llm` only when set.
- New dynamic variables `dialed_last4` ("4 1 2 3", empty for simulations) and `lo_first_name` ("Tal"). The scripts default to the number being called ("I'll send it to this number, the one ending in ...") and call `capture_mobile_number` with "called"; the full name stays in the voicemail only.
- Scripts rewritten as a short sales call: benefit-led hook, assumptive choice of two slots, one objection then one re-ask, expressive tags ([laughs], [sighs]) at most one per turn instead of typed "um". Every safety rule, limit and tool rule is unchanged (tests pin them).
- Opener keeps the AI disclosure and the recording notice as one natural sentence ("Full disclosure, I'm an AI assistant and this call may be recorded"). Dropping the disclosure was requested and not done: spec 7.3 and 10 require it, QA `identified_as_ai` grades it, and undisclosed AI sales calls to California consumers carry legal risk. Decision for Vincent and the client (see table).

## Browser test call (2026-12-02)

- **What:** New call drawer gets "Or talk in your browser": the operator talks to the real agent over WebRTC from the laptop microphone, no phone line. Needed because the team tests from outside the US and Twilio geo permissions block those numbers.
- **How:** `startBrowserCall` mints a conversation token (`GET /v1/convai/conversation/token`) which already carries the conversation id, so the call row holds it before the first turn: the agent tools and the post-call webhook find the call exactly as on a phone call. The browser connects with `@elevenlabs/client` and the same dynamic variables a phone call gets.
- **Safety:** reserved as `source: seed`, `is_seeded: true` on a demo lead with the 555 number `BROWSER_PHONE`: kill switch, mode and DNC gates apply; never on a line, never in the booked rate. Only roles that can place calls (admin, operator) can start one.
- **Cleanup:** a browser call left open (tab closed) is ended when the operator starts the next one; End marks the call ended and the transcript, outcome and QA still arrive from the webhook.
- **First live run (2026-12-02):** Khalil booked a slot end to end from the browser (capture_mobile_number, book_appointment, log_call_end, end_call all ok; webhook ingested). The agent spoke the goodbye twice: once as a reply, once inside end_call. The Ending section of both scripts and the end_call tool text now say: log_call_end first, silently, then the single goodbye only as the end_call message. send_sms_summary answered links_not_configured because the info and booking links are empty in Settings.

## Waiting for Vincent (not changed, spec gaps found in review)

| Item | Question |
|---|---|
| Calling-window ceiling | Settings accept 0 to 24 h; TCPA allows 8:00 to 21:00 local. Which hard limit to enforce? |
| Time zone per lead | Gate uses Pacific for every lead. Derive tz from state/ZIP, or restrict to PT leads? |
| Script B promise | Script B says a confirmation will be texted; no such SMS exists. Build it (phase 3) or drop the sentence? |
| Consent column on import | Add consent / consent source / date to the import, or keep per-lead toggling? |
| SMS template brand | Template says "Reconnect", spec says "Alex"; must match the 10DLC registration. |
| Brand name | Agent and SMS say "Reconnect"; spec and live agent say "Alex" (Q3). Pick one, then `agents:sync` and update the 10DLC text. |
| Approved flag (S2, N2-16) | `approved=false` blocks nothing today. Should it be a gate? |
| DNC and test numbers (S1) | A team number remapped in TEST is not checked against DNC. Check it, or leave? |
| Cancelled booking (S3) | Slot is freed but the lead stays `booked` and is never called again. Reopen the lead? |
| "unsubscribe" anywhere (N10) | Any message containing the word opts out. Keep wide, or narrow? |
| Tal's /tal actions (B-17) | Viewer sees Cancel, No-show, Listen. Spec names confirm, move, note only. |
| Calls columns (B-18) | Add Dialed column and Re-fetch recording / analysis fields from spec 6.2, 6.3? |
| Layout and a11y (B-12) | 1366 px table, mobile a11y. Scope and priority? |
| Script B text promise (Q6, F-12) | Prompt now drops the promise. Build a confirmation SMS (phase 3) or keep dropped? |
| End of call (Q2) | Needs `agents:sync` and one real call to confirm Alex hangs up. |
| AI disclosure (2026-12-01) | Request to drop "AI assistant" from the opener. Spec 7.3 and 10 require it and QA grades it; needs the client's legal sign-off before any change. |
