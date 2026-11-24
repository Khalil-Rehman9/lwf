import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { callMe, setTestNumbers } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { setSetting } from "@/lib/settings";
import { toE164Test, isUsNumber } from "@/lib/phone";
import { maskPhone } from "@/lib/mask";
import { mockEleven } from "@/lib/elevenlabs";
import { NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const op = sess("operator"), admin = sess("admin");
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });

describe("international team phones (TEST mode only)", () => {
  it("parses Vietnamese national and international formats, still rejects junk and non-allowed countries", () => {
    expect(toE164Test("0912345678")).toBe("+84912345678");
    expect(toE164Test("+84 912 345 678")).toBe("+84912345678");
    expect(toE164Test("(818) 555-0177")).toBe("+18185550177");
    expect(toE164Test("+44 7700 900123")).toBeNull(); // GB is not in the allowed list
    expect(toE164Test("12345")).toBeNull(); expect(toE164Test("")).toBeNull(); expect(toE164Test(null)).toBeNull();
    expect(isUsNumber("+84912345678")).toBe(false); expect(isUsNumber("+18185550177")).toBe(true);
  });

  it("team test numbers accept an allowed foreign number and reject others", async () => {
    await setTestNumbers(admin, ["0912345678", "(818) 555-0177"]);
    const row = await db.select().from(schema.setting).where(eq(schema.setting.key, "testNumbers"));
    expect(row[0].value).toEqual(["+84912345678", "+18185550177"]);
    await expect(setTestNumbers(admin, ["+44 7700 900123"])).rejects.toBeInstanceOf(InputError);
  });

  it("Call me dials a Vietnamese number in TEST mode, exactly the number typed", async () => {
    const r = await callMe(op, "Sang", "0912345678", "A", NOW);
    expect(r.ok).toBe(true);
    expect(mockEleven.dials.map((d) => d.toNumber)).toEqual(["+84912345678"]);
    const [c] = await db.select().from(schema.call);
    expect(c).toMatchObject({ source: "call_me", mode: "test", dialedNumber: "+84912345678" });
  });

  it("Call me refuses a non-US number when the app is effectively LIVE (US-only), and dials nothing", async () => {
    const prev = process.env.OUTBOUND_MODE;
    try {
      process.env.OUTBOUND_MODE = "live"; await setSetting("t", "mode", "live");
      await expect(callMe(op, "Sang", "0912345678", "A", NOW)).rejects.toBeInstanceOf(InputError);
      expect(mockEleven.dials).toHaveLength(0);
    } finally { if (prev === undefined) delete process.env.OUTBOUND_MODE; else process.env.OUTBOUND_MODE = prev; }
  });

  it("masks foreign numbers without showing the full number", () => {
    expect(maskPhone("+84912345678")).toBe("+84 ···-5678");
    expect(maskPhone("+18185550177")).toBe("(818) ···-0177");
    expect(maskPhone("+84912345678")).not.toContain("912345");
  });
});
