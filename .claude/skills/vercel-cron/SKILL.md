---
name: vercel-cron
description: Vercel Cron jobs for dispatcher, reconciler, backfill and reminders, including auth, idempotency, overlap safety and plan limits.
---
# Vercel Cron
- Define in `vercel.json`: dispatch `* * * * *`, reconcile `*/2 * * * *`, backfill `*/10 * * * *`, reminders `0 * * * *`, paths `/api/cron/<name>`.
- Vercel sends `Authorization: Bearer $CRON_SECRET` (set env var CRON_SECRET). Reject otherwise. Cron triggers GET.
- Plan limits: Hobby allows only daily crons; per-minute needs Pro. Document in docs/DECISIONS.md. Crons run on production deployment only; test locally by calling the route with the bearer header.
- Runs can overlap or double-fire: use a DB advisory lock (`pg_try_advisory_lock`) or `SKIP LOCKED` so two dispatchers never dial the same lead. Handlers must be idempotent.
- Time budget: keep each run under `maxDuration`; process batches (e.g. 20 leads) and stop.
- Record each run in a `cron_run` table (name, startedAt, ok, counts) for the health page.
