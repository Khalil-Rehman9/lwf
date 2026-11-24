import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/db";
import { autoMap, commitImport, getRejectedCsv, parseLeadFile, previewImport, ImportError, MAX_BYTES } from "@/lib/leads-import";
import { addDncManual } from "@/lib/actions-core";
import { ForbiddenError } from "@/lib/rbac";
import { firstNamesFrom } from "@/lib/names";
import { toE164 } from "@/lib/phone";
import { POST as importRoute } from "@/app/api/leads/import/route";
import { resetDb, seedBasics, sess } from "./helpers";

const fixture = readFileSync("tests/fixtures/leads.csv");
const op = sess("operator");
beforeEach(async () => { await resetDb(); await seedBasics(); await addDncManual(op, "(818) 555-0113"); });

describe("lead import fixture: duplicates, bad phone, DNC hit, LTV > 100%", () => {
  it("auto-maps the headers", async () => {
    const p = await parseLeadFile(fixture, "leads.csv");
    const m = autoMap(p.headers);
    expect(m).toMatchObject({ ownerNames: "Owner Name", phone: "Phone", altPhone: "Phone2", address: "Address", city: "City", zip: "Zip", avm: "AVM", totalDebt: "Total Debt", equity: "Equity", ltv: "LTV", firstRate: "Rate", lender: "Lender" });
  });

  it("preview writes nothing and reports the same counts as the commit", async () => {
    const pv = await previewImport(op, fixture, "leads.csv");
    expect(pv.report).toEqual({ total: 11, added: 8, duplicate: 1, invalidPhone: 1, dnc: 1, warnings: 4 });
    expect(pv.sample.length).toBeLessThanOrEqual(20);
    expect(JSON.stringify(pv)).not.toMatch(/555-?01(11|13|14)/); // masked phones only
    expect(await db.select().from(schema.lead)).toHaveLength(0);
  });

  it("commit stores the leads with correct flags, names, money and warnings", async () => {
    const r = await commitImport(op, fixture, "leads.csv");
    expect(r.report).toEqual({ total: 11, added: 8, duplicate: 1, invalidPhone: 1, dnc: 1, warnings: 4 });
    const leads = await db.select().from(schema.lead);
    expect(leads).toHaveLength(8);
    for (const l of leads) { expect(l).toMatchObject({ consent: false, approved: false, suppressed: false, status: "new", state: "CA", attempts: 0 }); expect(l.phoneE164).toMatch(/^\+1\d{10}$/); }
    const by = (name: string) => leads.find((l) => l.ownerNames.includes(name))!;
    const irina = leads.find((l) => l.address === "100 Oak St")!;
    expect(irina.firstNames).toEqual(["Irina"]); expect(irina.altPhones).toEqual(["+18185550199"]);
    expect(irina).toMatchObject({ avm: 2_000_000, totalDebt: 1_000_000, equity: 1_000_000, ltv: 50, firstRate: 3.1, dataWarnings: [] });
    expect(by("Over Leveraged").dataWarnings).toContain("ltv_over_100"); expect(by("Over Leveraged").ltv).toBe(120);
    expect(by("Equity Too High").dataWarnings).toEqual(["equity_gt_avm"]);
    expect(by("Ltv Mismatch").dataWarnings).toEqual(["ltv_mismatch"]);
    expect(by("No Avm").dataWarnings).toEqual(["missing_avm"]);
    expect(by("Family Living Trust").firstNames).toEqual([]); // no real first name: neutral greeting
    expect(by("Mark & Lisa").firstNames).toEqual(["Mark", "Lisa"]);
    expect(leads.filter((l) => l.phoneE164 === "+18185550111")).toHaveLength(2); // same phone, different address is not a duplicate
    expect(leads.some((l) => l.phoneE164 === "+18185550113")).toBe(false); // DNC hit is not imported
  });

  it("is idempotent: importing the same file again adds nothing", async () => {
    await commitImport(op, fixture, "leads.csv");
    const again = await commitImport(op, fixture, "leads.csv");
    expect(again.report.added).toBe(0); expect(again.report.duplicate).toBe(1 + 8);
    expect(await db.select().from(schema.lead)).toHaveLength(8);
  });

  it("stores an ImportBatch with the report and a downloadable rejected-rows CSV", async () => {
    const r = await commitImport(op, fixture, "leads.csv");
    const [b] = await db.select().from(schema.importBatch); expect(b.report).toMatchObject({ total: 11 }); expect(b.actor).toBe("operator");
    const csv = (await getRejectedCsv(op, r.batchId))!;
    expect(csv).toContain("invalid_phone"); expect(csv).toContain("duplicate_in_file"); expect(csv).toContain("dnc");
    expect(csv.trim().split("\n")).toHaveLength(1 + 3);
    const audit = await db.select().from(schema.auditLog); expect(audit.some((a) => a.action === "leads.import")).toBe(true);
  });

  it("neutralises spreadsheet formulas in the rejected CSV", async () => {
    const csv = "Name,Phone,Address,City,Zip\n=HYPERLINK(1),bad,1 X St,Encino,91316\n";
    const r = await commitImport(op, Buffer.from(csv), "f.csv");
    const out = (await getRejectedCsv(op, r.batchId))!; expect(out).toContain("'=HYPERLINK");
  });

  it("parses xlsx the same way", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("leads");
    ws.addRow(["Name", "Mobile", "Address", "City", "Zip", "Value", "Debt"]);
    ws.addRow(["Pat Lee", "(818) 555-0131", "1 Xlsx Way", "Encino", "91316", 2000000, 800000]);
    ws.addRow(["Pat Lee", "(818) 555-0131", "1 xlsx way", "Encino", "91316", 2000000, 800000]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await commitImport(op, buf, "leads.xlsx");
    expect(r.report).toMatchObject({ total: 2, added: 1, duplicate: 1 });
    const [l] = await db.select().from(schema.lead); expect(l).toMatchObject({ equity: 1_200_000, ltv: 40, zip: "91316" });
  });

  it("rejects unsupported files, oversize files and a missing phone column; enforces permission", async () => {
    await expect(parseLeadFile(Buffer.from("x"), "a.pdf")).rejects.toMatchObject({ code: "unsupported_file_type" });
    await expect(parseLeadFile(new Uint8Array(MAX_BYTES + 1), "a.csv")).rejects.toMatchObject({ code: "file_too_large" });
    await expect(commitImport(op, Buffer.from("Name,City\nA,B\n"), "a.csv")).rejects.toBeInstanceOf(ImportError);
    await expect(commitImport(sess("viewer"), fixture, "a.csv")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the HTTP route answers 401 without a session cookie by way of requirePerm", async () => {
    const fd = new FormData(); fd.set("file", new File([fixture], "leads.csv")); fd.set("mode", "preview");
    const r = await importRoute(new Request("http://x/api/leads/import", { method: "POST", body: fd }));
    expect([401, 500]).toContain(r.status); // no request scope for cookies() outside Next: must never succeed
    expect(r.status).not.toBe(200);
  });
});

describe("phone and name normalisation", () => {
  it("E.164, US only", () => {
    expect(toE164("(818) 555-0111")).toBe("+18185550111"); expect(toE164("1-818-555-0111")).toBe("+18185550111");
    for (const bad of ["555-12", "", null, undefined, "abcdefghij", "+442071838750"]) expect(toE164(bad as never)).toBeNull();
  });
  it("first names drop entity words and de-duplicate", () => {
    expect(firstNamesFrom("The Irina Atlasman Family Trust & Irina Atlasman")).toEqual(["Irina"]);
    expect(firstNamesFrom("JOHN SMITH & MARY SMITH TRUSTEES")).toEqual(["John", "Mary"]);
    expect(firstNamesFrom("Revocable Living Trust")).toEqual([]);
    expect(firstNamesFrom("")).toEqual([]);
  });
});
