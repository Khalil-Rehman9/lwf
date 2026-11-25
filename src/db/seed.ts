/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import { readFileSync, existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, sql, schema } from "./index";
import { hashPassword } from "../lib/auth";
import { DEFAULTS } from "../lib/settings";
import { usFederalHolidays } from "../lib/holidays";
import { firstNamesFrom } from "../lib/names";

async function main() {
  // users
  const adminPw = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (!adminPw) throw new Error("SEED_ADMIN_PASSWORD required");
  const users: [string, string, "admin" | "operator" | "viewer"][] = [
    [(process.env.SEED_ADMIN_USER?.trim() || "admin").trim().toLowerCase(), adminPw, "admin"], ["operator", adminPw, "operator"], ["tal", adminPw, "viewer"],
  ];
  for (const [username, pw, role] of users) {
    await db.insert(schema.user).values({ username, passwordHash: await hashPassword(pw), role }).onConflictDoNothing({ target: schema.user.username });
  }
  // settings (insert only missing keys; kill switch ON by default)
  const overrides = existsSync("data/settings.seed.json") ? JSON.parse(readFileSync("data/settings.seed.json", "utf8")) : {};
  for (const [key, value] of Object.entries({ ...DEFAULTS, ...overrides })) {
    if (value === null) continue; // system-written caches (e.g. credits) have no seed value and the column is NOT NULL
    await db.insert(schema.setting).values({ key, value: value as never }).onConflictDoNothing({ target: schema.setting.key });
  }
  // holidays: current + next year
  const y = new Date().getUTCFullYear();
  for (const yr of [y, y + 1]) for (const [date, name] of usFederalHolidays(yr)) await db.insert(schema.holiday).values({ date, name }).onConflictDoNothing({ target: schema.holiday.date });
  // default availability Mon-Fri 10:00-16:00 PT
  const hasAvail = await db.select({ id: schema.availability.id }).from(schema.availability).limit(1);
  if (hasAvail.length === 0) for (let weekday = 1; weekday <= 5; weekday++) await db.insert(schema.availability).values({ weekday, start: "10:00", end: "16:00", type: "open" });
  // leads from scraped pilot data
  let leads = 0;
  if (existsSync("data/leads.seed.json")) {
    const rows = JSON.parse(readFileSync("data/leads.seed.json", "utf8")) as Record<string, any>[];
    for (const r of rows) {
      const warnings: string[] = [];
      if (r.ltv > 100 || r.equity < 0) warnings.push("ltv_over_100");
      if (r.firstRate == null) warnings.push("missing_first_rate");
      const [ins] = await db.insert(schema.lead).values({
        sourceFile: "pilot-export", ownerNames: r.ownerNames, firstNames: firstNamesFrom(r.ownerNames), address: r.address, city: r.city, state: r.state, zip: r.zip,
        propertyType: r.propertyType, yearBuilt: r.yearBuilt, phoneE164: r.phoneE164, phoneType: r.phoneType, avm: r.avm, totalDebt: r.totalDebt, equity: r.equity,
        ltv: r.ltv, firstRate: r.firstRate, suppressed: r.suppressed || r.dnc, consent: r.consent, approved: r.approved, dataWarnings: warnings,
      }).onConflictDoNothing().returning({ id: schema.lead.id });
      if (ins) leads++;
      if (r.dnc) {
        const [l] = await db.select({ id: schema.lead.id }).from(schema.lead).where(eq(schema.lead.phoneE164, r.phoneE164)).limit(1);
        await db.insert(schema.dnc).values({ phoneE164: r.phoneE164, leadId: l?.id, reason: "import", createdBy: "seed" }).onConflictDoNothing();
      }
    }
  }
  console.log(`seed done (leads added: ${leads})`);
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
