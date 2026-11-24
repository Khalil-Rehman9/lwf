---
name: twilio-voice-sms
description: Twilio Voice status callbacks, SMS via Messaging Service, 10DLC, STOP/HELP handling, signature validation, Lookup. Use for call status, SMS sending and inbound webhooks.
---
# Twilio Voice + SMS
Confirm details in current Twilio docs when unsure.
- SDK: `twilio`. Validate every inbound webhook with `twilio.validateRequest(authToken, signatureHeader, fullPublicUrl, params)`. Params are the form-encoded body as an object. URL must match exactly what is configured in Twilio (use `APP_BASE_URL`).
- Voice status callback events: `initiated ringing answered completed`. Map CallStatus (queued, ringing, in-progress, completed, busy, failed, no-answer, canceled). Statuses never go backwards. `AnsweredBy` appears only with machine detection enabled.
- Outbound call is placed through ElevenLabs' Twilio integration; we still receive status through the callback configured on the Twilio number or call. If callbacks cannot be attached, rely on the reconciler (`calls(sid).fetch()`).
- SMS: send with `messagingServiceSid` (not a raw From) and `statusCallback`. Statuses: queued, sent, delivered, failed, undelivered. Store `twilioSid`.
- 10DLC: A2P brand + campaign must be approved before US carrier-compliant SMS. Until the readiness flag is set, SMS is `logged_only` (never sent).
- Inbound SMS webhook: body `Body`, `From`. Opt-out keywords STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT -> add to Dnc (reason sms_stop), mark lead suppressed, respond with empty TwiML (Twilio auto-replies for STOP when Advanced Opt-Out is on). HELP -> short help message with company name and callback number.
- SMS template: spec section 7.5, always including "Reply STOP to opt out".
- Lookup v2 (optional, `TWILIO_LOOKUP_ENABLED`): line type intelligence to set `phoneType`. Cache result on lead; it costs money per lookup.
- Webhook handlers: respond fast, dedupe on `(CallSid|MessageSid, status)`.
