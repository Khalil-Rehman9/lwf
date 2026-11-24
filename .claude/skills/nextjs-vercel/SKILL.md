---
name: nextjs-vercel
description: Conventions for Next.js App Router on Vercel in this project: route handlers, server actions, runtime, caching, env, deployment limits. Use when creating pages, API routes or deploying.
---
# Next.js on Vercel
- App Router, TypeScript strict. Server components by default; client components only for interactivity (tables with filters, live Floor polling).
- Route handlers that touch DB, Twilio, ElevenLabs: `export const runtime = 'nodejs'; export const dynamic = 'force-dynamic'`.
- Mutations: server actions or POST route handlers, both call `requireRole()` first. Never trust client role.
- Webhooks: read raw body with `await req.text()` BEFORE parsing (signature checks need exact bytes). Respond 200 quickly; do heavy work after recording the event in `webhook_event` (use `after()` from `next/server` for post-response work, or keep work small).
- Function duration: set `export const maxDuration` for cron and webhook routes (e.g. 60). Keep DB connections pooled (Neon serverless driver or pooled URL).
- Env: validate once in `src/lib/env.ts` with zod; fail fast. Only `NEXT_PUBLIC_*` reaches the browser; none of ours are secrets.
- Headers: `X-Robots-Tag: noindex` via `next.config` headers or middleware.
- Middleware: protect everything except `/login`, `/api/webhooks/*`, `/api/cron/*`, `/api/agent-tools/*` (those use their own secret/signature checks inside the handler).
- Public webhook URL must equal what Twilio signs: use `APP_BASE_URL`, not the request host, when validating.
- Check current Next.js and Vercel docs when unsure about an API; versions move fast.
