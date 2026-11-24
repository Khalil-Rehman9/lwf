---
name: lead-import-pipeline
description: Importing .xlsx/.csv leads: column mapping, phone normalization, dedupe, validation, DNC check, import report.
---
# Lead import
- Parse csv with papaparse, xlsx with exceljs/xlsx; stream or cap rows (e.g. 50k). Preview first 20 rows with auto-detected mapping, user confirms, then commit in batches in a transaction.
- Header aliases: name/owner/owner name, phone/mobile/cell/phone1, address/situs, city, zip/postal, avm/value/estimated value, debt/total debt/balance, equity, ltv, rate/first rate, lender. Case/space-insensitive.
- Phone: libphonenumber-js, default country US; reject invalid; keep extra numbers in `altPhones`.
- Names: split multiple owners; `firstNames` drops entity words (Trust, Family, Living, Revocable, Rlt, Fmtr, Estate, etc.). If no real first name remains, leave empty so the agent uses a neutral greeting.
- Money fields: strip `$` and commas. Compute missing equity = avm - totalDebt, missing ltv = totalDebt / avm.
- Warnings (never reject): equity > avm, ltv mismatch > 1%, ltv > 100%, missing avm.
- Dedupe: key phoneE164 + lowercase normalized address; merge strategy: keep existing, report duplicate.
- Result object: `{total, added, duplicate, invalidPhone, dnc, warnings}` shown in UI and stored (ImportBatch table).
- Defaults for new leads: `consent=false`, `approved=false`, `suppressed=false`, status new.
