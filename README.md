# LWF "Alex" Outbound Caller

AI voice agent "Alex" (ElevenLabs) calls homeowners in NW Los Angeles via Twilio and books 10-minute slots with loan officer Tal Topel.
A single Next.js app: dashboard for the team, webhooks, cron, and agent tools; Postgres holds state.

## Stack

Next.js 15 (App Router, TypeScript), Drizzle + Postgres (Supabase), ElevenLabs Conversational AI, Twilio Voice/SMS, Tailwind, vitest, deployed on Vercel.

## Structure

```
src/app/        (app)/ screens, api/ (auth, cron, webhooks, agent-tools, floor, health, leads)
src/lib/        gates, dispatcher, booking, rbac, settings, queries, providers
src/agents/     script-a.md, script-b.md, banned-words, sync.ts (agents:sync)
src/db/         schema, migrations, migrate, seed, set-password
tests/          vitest (real DB, mock providers)     e2e/smoke.py  Playwright smoke
docs/           DECISIONS, SPEC_COVERAGE, test-guide   handoff/  static UI preview
.claude/        SPEC.md (source of truth), PROJECT_PLAN.md, skills, agents
```

## Running locally

```bash
docker run -d --name lwf-pg -e POSTGRES_PASSWORD=lwf -p 54329:5432 postgres   # DB lwf_alex
cp .env.example .env.local        # fill in AUTH_SECRET, SEED_ADMIN_PASSWORD; MOCK_PROVIDERS=true
pnpm install
pnpm db:migrate && pnpm db:seed
pnpm dev                          # http://localhost:3000
```

Create the `lwf_alex` database before migrating if the image doesn't have it yet. Log in with the seed account `admin` (or `SEED_ADMIN_USER`), `operator`, `tal`; all three share the password from `SEED_ADMIN_PASSWORD`.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm typecheck` / `lint` | tsc, next lint |
| `pnpm test` | vitest (DB `lwf_alex_test`, auto-migrates) |
| `pnpm db:generate` / `db:migrate` / `db:seed` | Drizzle |
| `pnpm agents:sync` | push prompts and config to ElevenLabs |
| `pnpm users:set-password` | reset password for a single user |

## Environment variables (name, purpose, required?)

| Group | Variable | Purpose | Required |
|---|---|---|---|
| Core | `DATABASE_URL` | Postgres | Yes |
| | `AUTH_SECRET` | sign session JWT | Yes (prod) |
| | `APP_BASE_URL` | public URL, used to verify Twilio signatures | Yes (prod) |
| Mode | `OUTBOUND_MODE` | `live` = LIVE env layer; defaults to test | No |
| | `DIALER_ENABLED` | enable automatic dispatcher | No |
| | `MOCK_PROVIDERS` | mock providers, no real calls | Local/test |
| | `TEST_DIAL_COUNTRIES` | countries allowed in TEST, defaults to `US,VN` | No |
| Internal secrets | `CRON_SECRET` | Bearer token for `/api/cron/*` | Yes (prod) |
| | `AGENT_TOOL_SECRET` | header for agent tools | Yes (prod) |
| ElevenLabs | `ELEVENLABS_API_KEY` | requires `convai_write` permission | Real calls |
| | `ELEVENLABS_WEBHOOK_SECRET` | HMAC post-call | Real calls |
| | `ELEVENLABS_AGENT_ID_A`, `_B` | agent Script A/B | Real calls |
| | `ELEVENLABS_PHONE_NUMBER_ID` | imported phone number | Real calls |
| | `ELEVENLABS_VOICE_ID`, `ELEVENLABS_LLM` | agent voice and LLM (defaults to Hope, `gpt-6-luna`), applied when running `agents:sync` | No |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | API, webhook verification | Real calls/SMS |
| | `TWILIO_MESSAGING_SERVICE_SID`, `TWILIO_FROM_NUMBER` | send SMS | Real SMS |
| | `TWILIO_LOOKUP_ENABLED` | look up number type (cell/landline) | No |
| Seed | `SEED_ADMIN_USER`, `SEED_ADMIN_PASSWORD` | seed account | When seeding |

## Safety model

- Kill switch defaults to **ON**: blocks Call me, Call now, seeds, and campaigns. Only admins can disable it; operators can enable it.
- Demo seeds (Settings): agent-to-agent simulation using ElevenLabs simulation test `alex-seed-<persona>` (reused, not newly created), runs for up to ~45 s, does not use Twilio phone lines.
- In-browser test calls (Floor → New call → "Or talk in your browser"): talk to the real agent via microphone (WebRTC, `@elevenlabs/client`), no phone line used; tools and webhooks work like a real call; counted as seeded (visible in Calls with "Include seeded").
- LIVE requires both layers: DB `mode=live` **and** `OUTBOUND_MODE=live`; missing either layer means TEST.
- TEST: all calls redirect to the team's test number; international numbers only in TEST (`TEST_DIAL_COUNTRIES`). LIVE allows US numbers only.
- 11 gates before dialing (`src/lib/gates.ts`), fail closed. Full phone numbers are never exposed; view a number via Show number (audited).

## Roles

| Role | Key permissions |
|---|---|
| admin | everything: disable kill switch, change mode, SMS, dialer, test numbers, remove DNC, audit, agent versions |
| operator | leads, campaign, Call now, add DNC, Show number, enable kill switch, Health/QA |
| viewer (`tal`) | view, recordings, manage bookings |

All roles can change their own password at `/account` (user chip in the left sidebar). Full matrix: `src/lib/rbac.ts`.

## Deploy (Vercel)

- Deploy from Git; redeploy after changing env vars.
- Supabase pooler: app uses transaction pooler on port **6543**; `db:migrate`, `db:seed`, `agents:sync` use session pooler on port **5432**. RLS is enabled for all tables.
- Per-minute cron (`vercel.json`) requires Vercel **Pro**; for Hobby see `docs/DECISIONS.md` section 4.
- Schema changes: run `pnpm db:migrate` before pushing. Prompt changes: run `pnpm agents:sync`.

## Useful commands

```bash
TARGET_USER=operator NEWPW='...' pnpm users:set-password   # password >= 12 chars, read from env only
pnpm agents:sync
TEST_DB_NAME=lwf_alex_test2 pnpm test                      # separate test DB
```

## Documentation

- `docs/test-guide.md`: manual and automated testing guide
- `docs/DECISIONS.md`: technical decisions
- `docs/SPEC_COVERAGE.md`: which file covers which part of the spec
- `.claude/SPEC.md`, `.claude/PROJECT_PLAN.md`: spec and project plan
- `handoff/index.html`: UI preview (open in browser), `handoff/README.md`
