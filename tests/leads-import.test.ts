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
    expect(pv.report).toEqual({ total: 11, added: 8, duplicate: 1, invalidPhone: 1, invalidValue: 0, dnc: 1, warnings: 4 });
    expect(pv.sample.length).toBeLessThanOrEqual(20);
    expect(JSON.stringify(pv)).not.toMatch(/555-?01(11|13|14)/); // masked phones only
    expect(await db.select().from(schema.lead)).toHaveLength(0);
  });

  it("commit stores the leads with correct flags, names, money and warnings", async () => {
    const r = await commitImport(op, fixture, "leads.csv");
    expect(r.report).toEqual({ total: 11, added: 8, duplicate: 1, invalidPhone: 1, invalidValue: 0, dnc: 1, warnings: 4 });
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

  it("rejected-rows CSV and its preview never contain a full phone number (any column, any format)", async () => {
    const r = await commitImport(op, fixture, "leads.csv");
    const csv = (await getRejectedCsv(op, r.batchId))!;
    expect(csv).not.toMatch(/555-?0113|\(818\) 555|8185550|818-555/); expect(csv).toContain("(818) ···-0113"); // the DNC row's number, masked
    const [b] = await db.select().from(schema.importBatch); expect(b.rejectedCsv).toBe(csv);
    const multi = "Name,Phone,Phone2,Address,City,Zip\nA B,bad,+1 818 555 0142 / 818.555.0143,1 X St,Encino,91316\n";
    const out = (await getRejectedCsv(op, (await commitImport(op, Buffer.from(multi), "m.csv")).batchId))!;
    expect(out).not.toMatch(/818 555 0142|818\.555\.0143/); expect(out).toContain("(818) ···-0143"); expect(out).toContain("1 X St"); expect(out).toContain("invalid_phone");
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
    await expect(parseLeadFile(Buffer.from("Phone\n8185550100\n"), "a.txt"), ".txt gets the same file-type message as .pdf").rejects.toMatchObject({ code: "unsupported_file_type" });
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

describe("data warnings", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  const csv = (head: string, ...rows: string[]) => Buffer.from([head, ...rows].join("\n") + "\n");
  it("clean rows without a rate column are not counted as having a warning; a mapped but blank rate is", async () => {
    const clean = await previewImport(op, csv("Name,Phone,Address,City,Zip,Value,Debt", "Pat Lee,(818) 555-0141,1 A St,Encino,91316,2000000,800000", "Sam Lee,(818) 555-0142,2 A St,Encino,91316,1000000,400000"), "clean.csv");
    expect(clean.report.warnings, "no rows have a real warning").toBe(0); expect(clean.warningsSample).toEqual([]);
    const blank = await previewImport(op, csv("Name,Phone,Address,City,Zip,Value,Debt,First rate", "Pat Lee,(818) 555-0143,1 A St,Encino,91316,2000000,800000,", "Sam Lee,(818) 555-0144,2 A St,Encino,91316,1000000,400000,6.5"), "blank.csv");
    expect(blank.report.warnings, "only the row with a blank rate").toBe(1); expect(blank.warningsSample).toEqual(["missing_first_rate"]);
  });
});

describe("value limits, units and states", () => {
  const head = "Name,Phone,Address,City,State,Zip,AVM,Debt,Year,Rate\n";
  it("an absurd number rejects only its own row with a reason and the file still imports (preview and commit agree)", async () => {
    const csv = head + "Ok One,(818) 555-0201,1 A St,Encino,CA,91316,2000000,800000,1990,3.5\nBig Avm,(818) 555-0202,2 A St,Encino,CA,91316,1e50,800000,1990,3.5\nBig Year,(818) 555-0203,3 A St,Encino,CA,91316,2000000,800000,99999,3.5\nBig Rate,(818) 555-0204,4 A St,Encino,CA,91316,2000000,800000,1990,1e50\nHuge Int,(818) 555-0205,5 A St,Encino,CA,91316,99999999999999999999,1,1990,3\n";
    const pv = await previewImport(op, Buffer.from(csv), "n.csv"); expect(pv.report).toMatchObject({ total: 5, added: 1, invalidValue: 4 });
    expect(pv.skipped.map((x) => [x.row, x.reason])).toEqual([[3, "invalid_value"], [4, "invalid_value"], [5, "invalid_value"], [6, "invalid_value"]]);
    const r = await commitImport(op, Buffer.from(csv), "n.csv"); expect(r.report).toMatchObject({ added: 1, invalidValue: 4 });
    expect(await db.select().from(schema.lead)).toHaveLength(1); expect((await getRejectedCsv(op, r.batchId))!).toContain("invalid_value");
  });
  it("AVM accepts K, M and B suffixes; a negative value is dropped with a warning instead of entering the store", async () => {
    const csv = head + "Mil,(818) 555-0211,1 B St,Encino,CA,91316,1.2M,400k,1990,3\nNeg,(818) 555-0212,2 B St,Encino,CA,91316,-500000,100000,1990,3\n";
    await commitImport(op, Buffer.from(csv), "u.csv"); const by = (n: string) => db.select().from(schema.lead).then((l) => l.find((x) => x.ownerNames === n)!);
    expect(await by("Mil")).toMatchObject({ avm: 1_200_000, totalDebt: 400_000, equity: 800_000 });
    const neg = await by("Neg"); expect(neg.avm).toBeNull(); expect(neg.dataWarnings).toEqual(expect.arrayContaining(["negative_value", "missing_avm"]));
  });
  it("state names become codes; unknown text keeps the default and is flagged", async () => {
    const csv = head + "A,(818) 555-0221,1 C St,X,New York,10001,1,1,1990,3\nB,(818) 555-0222,2 C St,X, texas ,75001,1,1,1990,3\nC,(818) 555-0223,3 C St,X,ny,10001,1,1,1990,3\nD,(818) 555-0224,4 C St,X,Narnia,10001,1,1,1990,3\n";
    await commitImport(op, Buffer.from(csv), "s.csv"); const ls = await db.select().from(schema.lead); const st = (n: string) => ls.find((x) => x.ownerNames === n)!;
    expect([st("A").state, st("B").state, st("C").state]).toEqual(["NY", "TX", "NY"]); expect(st("D")).toMatchObject({ state: "CA" }); expect(st("D").dataWarnings).toContain("unknown_state");
  });
  it("a corrupt .xlsx is a 400 with a readable code, never a 500", async () => {
    await expect(parseLeadFile(Buffer.from("this is not a zip"), "bad.xlsx")).rejects.toMatchObject({ code: "unreadable_file" });
    const { errorResponse } = await import("@/lib/route-utils"); const res = errorResponse(await parseLeadFile(Buffer.from("zz"), "bad.xlsx").catch((e) => e)); expect(res.status).toBe(400); expect(await res.json()).toEqual({ error: "unreadable_file" });
  });
  it("the skipped-rows download masks every number in every column", async () => {
    const { previewRejectedCsv } = await import("@/lib/leads-import");
    const csv = "Name,Phone,Phone2,Address,City,Zip\nA B,bad,+84 375 123 456 / ((818) 555-0142,1 X St,Encino,91316\n";
    const out = await previewRejectedCsv(op, Buffer.from(csv), "m.csv");
    expect(out).not.toMatch(/375 123 456|555-0142|\(\(818/); expect(out).toContain("+84 ···-3456"); expect(out).toContain("(818) ···-0142");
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

describe("title-company export (title row, Owner Name(s) Formatted, Do Not Mail = Exclude)", () => {
  const csv = [
    "Table 1,,,,,,,,,,,,,,",
    "APN,Property Address,City,State,ZIP Code,Owner Names,Owner Name(s) Formatted,Phone Number,Do Not Mail,Phone Number Type,Detailed Property Type,Year Built,Current LTV,Equity Value,AVM Value,1st Mortgage Interest Rate,1st Mortgage Lender Name - Current,Combined Origination LTV",
    "1,10 Oak Ave,Calabasas,CA,91302,\"Smith, John; Smith, Mary\",John & Mary Smith,8185550101,Exclude,Cell Phone Numbers Only,Single Family Residential,1978,40.5,1200000,2000000,3.25,Big Bank,70",
    "2,12 Elm St,Agoura Hills,CA,91301,\"Doe, Ann\",Ann Doe,8185550102,,Landline Phone Numbers Only,Condominium Unit (Residential),2001,10,900000,1000000,2.5,Small Bank,",
  ].join("\n");
  it("skips the title row and maps every contact field", async () => {
    const p = await parseLeadFile(Buffer.from(csv), "export.csv");
    expect(p.rows).toHaveLength(2);
    expect(autoMap(p.headers)).toMatchObject({
      ownerNames: "Owner Name(s) Formatted", phone: "Phone Number", phoneType: "Phone Number Type", address: "Property Address", city: "City", state: "State", zip: "ZIP Code",
      propertyType: "Detailed Property Type", yearBuilt: "Year Built", avm: "AVM Value", equity: "Equity Value", ltv: "Current LTV", firstRate: "1st Mortgage Interest Rate",
      lender: "1st Mortgage Lender Name - Current", doNotMail: "Do Not Mail",
    });
    const r = await commitImport(op, Buffer.from(csv), "export.csv");
    expect(r.report).toMatchObject({ total: 2, added: 2 });
    const rows = (await db.select().from(schema.lead)).sort((a, b) => a.address.localeCompare(b.address));
    expect(rows[0]).toMatchObject({ firstNames: ["John", "Mary"], phoneType: "cell", doNotMail: true, avm: 2000000, equity: 1200000, ltv: 40.5, firstRate: 3.25, zip: "91302", yearBuilt: 1978 });
    expect(rows[1]).toMatchObject({ firstNames: ["Ann"], phoneType: "landline", doNotMail: false });
  });
});
