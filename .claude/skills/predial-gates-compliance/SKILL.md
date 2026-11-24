---
name: predial-gates-compliance
description: Rules for the 11 pre-dial gates, TEST/LIVE modes, DNC, consent, call windows and outbound-call compliance. Use whenever code can dial, text, or change DNC/consent/mode.
---
# Pre-dial gates and compliance
Implement spec 4.1 and section 10 literally, in the listed order, as a pure function plus thin DB loader. Every gate failure returns a stable `skipReason` string (e.g. `kill_switch`, `dialer_disabled`, `outside_window`, `holiday`, `dnc`, `suppressed`, `no_consent`, `lead_busy`, `max_attempts`, `cooldown`, `landline_script_a`, `no_quota`, `no_capacity`).
- Fail closed: if a setting or lookup is missing or errors, do not dial.
- Kill switch: operators may turn ON; only admins turn OFF.
- LIVE = DB mode live AND env OUTBOUND_MODE=live. Otherwise remap to team test numbers (deterministic by lead id) and use that same number for SMS.
- DNC compare in E.164; check internal list on import, before dial, before SMS. National Registry scrub in Phase 2.
- Call window uses the LEAD's local time (default 09:00-20:00), skip holidays from the Holiday table. Test DST boundaries.
- Callbacks due at `nextCallAt` bypass cooldown only, never other gates.
- No gate may be bypassed by "Call now"; Call me bypasses lead-specific gates only because it dials a user-entered number, but still obeys kill switch and mode.
- SMS only after in-call consent, includes "Reply STOP", STOP -> DNC.
- Agent never quotes rates or gives loan advice; QA checks enforce this after each call.
- Log gate decisions per call/lead (no full numbers).
