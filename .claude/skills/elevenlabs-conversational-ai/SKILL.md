---
name: elevenlabs-conversational-ai
description: ElevenLabs Conversational AI agents for outbound calls: agent config, dynamic variables, Twilio outbound call API, webhook tools, post-call webhook and HMAC verification. Use for any voice agent, prompt sync or call-ingest work.
---
# ElevenLabs Conversational AI
Always confirm exact endpoints and field names in the current ElevenLabs docs (docs.elevenlabs.io / elevenlabs.io/docs) before coding; this is a map, not a contract.

## Pieces
- Agent: prompt, first message, voice, LLM, tools, dynamic variables, analysis (evaluation criteria + data collection), post-call webhook. We keep two agents: variant A and B. Manage them from code (`src/agents/sync.ts`) so prompts are versioned; hash the prompt into `AgentVersion.promptHash`.
- Dynamic variables: referenced in prompt as `{{homeowner_first_name}}` etc. Pass values per call in `conversation_initiation_client_data.dynamic_variables`. Every variable used in the prompt must be provided or the call may fail, so always send all of spec 7.1 (empty string for none, neutral greeting handled in prompt).
- Outbound via Twilio: `POST https://api.elevenlabs.io/v1/convai/twilio/outbound-call` with `agent_id`, `agent_phone_number_id`, `to_number`, `conversation_initiation_client_data`. Header `xi-api-key`. Response returns conversation id and call sid; store both.
- Tools: server (webhook) tools call our `/api/agent-tools/<name>` with a secret header. Keep tool input schemas tiny. Tool endpoints must answer fast (< 3 s) and be idempotent; return short natural-language-friendly JSON the agent can speak from.
- Post-call webhook (`post_call_transcription`): signed. Header `ElevenLabs-Signature` carries a timestamp and HMAC-SHA256 of `timestamp.rawBody` with the webhook secret. Verify with a constant-time compare and reject old timestamps (about 30 min). Use the SDK helper if available. Payload has transcript turns, analysis, metadata; audio may arrive as separate event or must be fetched via API (`GET /v1/convai/conversations/{id}/audio`).
- Voicemail: enable voicemail detection / end-call on machine as available; outcome `voicemail`. Agent must not state financial details on voicemail.
- Guardrails belong in the prompt AND in post-call QA (deterministic checks in our code).
- Testing: use the ElevenLabs simulate-conversation API for seeded personas (warm, busy, hostile, voicemail) where possible, mark calls `isSeeded`.

## Do not
- Put secrets in prompts. Do not read AVM/equity/lender in prompt-visible text unless needed for logic; never speak them.
