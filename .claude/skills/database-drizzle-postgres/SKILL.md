---
name: database-drizzle-postgres
description: Postgres + Drizzle schema, migrations, transactions, locks, partial unique indexes and idempotency tables for this project. Use for schema or data-access work.
---
# Postgres + Drizzle
- Schema in `src/db/schema.ts`, migrations via drizzle-kit (`generate`, `migrate`); commit migration files. Use `timestamp(..., {withTimezone:true})` everywhere, store UTC.
- Enums for statuses and outcomes exactly as in spec section 5. Arrays (`firstNames`, `altPhones`, `dataWarnings`) as `text().array()` or jsonb.
- Phone numbers: E.164 text, indexed. Dedupe key: `phoneE164` + normalized address.
- Integrity via DB, not only code:
  - partial unique index: one active booking per slot start (per loan officer in Phase 3);
  - partial unique index: one active call per lead;
  - unique `(provider, eventKey)` in `webhook_event`;
  - unique `(callId, name, argsHash)` in `tool_call`.
- Transactions for: booking creation, dial reservation (lock lead `FOR UPDATE SKIP LOCKED`, insert Call, update CampaignLead), DNC add (insert Dnc + suppress lead + update outcome).
- Status transitions: `UPDATE ... WHERE status IN (allowed previous states)` and check affected rows; never overwrite a later state.
- Audit: helper `audit({actor, action, entity, before, after})` called inside the same transaction as the change.
- Tests run against a real Postgres (docker or Neon branch), not mocks, for locking and constraint tests.
