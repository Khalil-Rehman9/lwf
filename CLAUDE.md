# LWF "Alex" Outbound Caller

Next.js (App Router, TypeScript) on Vercel. AI voice agent "Alex" (ElevenLabs Conversational AI) calls NW Los Angeles homeowners via Twilio and books 10-minute slots with loan officer Tal Topel.

Read first, in order:
1. `.claude/SPEC.md` (source of truth, Vietnamese; do not change it)
2. `.claude/PROJECT_PLAN.md` (build order, tasks, acceptance checks)
3. The relevant skill in `.claude/skills/` before touching that area.

Rules:
- Spec wins over the plan; plan wins over your assumptions. If the spec is silent, choose the safest option for compliance (DNC, consent, TEST mode) and note it in `docs/DECISIONS.md`.
- All permission checks run on the server. All times stored UTC, shown in America/Los_Angeles.
- Never log full phone numbers or transcripts in production. Secrets only in env.
- Every webhook, dial, tool call and SMS send is idempotent.
- Default mode is TEST. LIVE needs DB mode=live AND `OUTBOUND_MODE=live`.
- Work phase by phase. Finish a phase's acceptance checklist (typecheck, lint, tests) before starting the next.
- Use subagents in `.claude/agents/` for focused work; use `/build-phase` command to start a phase.
- Markdown files (README, `docs/*.md`, notes in `.claude/`): short and to the point. Main ideas only, bullets and tables over paragraphs, no filler or repeated explanations. `.claude/SPEC.md` is exempt (do not change it).
- Never put real secrets, passwords or real homeowner data in any file that can be committed.
