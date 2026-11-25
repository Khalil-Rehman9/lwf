import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "@/lib/settings";

describe("seed settings", () => {
  const seed = readFileSync(new URL("../src/db/seed.ts", import.meta.url), "utf8");
  it("skips defaults that are null because the setting column is NOT NULL", () => {
    const nullKeys = Object.entries(DEFAULTS).filter(([, v]) => v === null).map(([k]) => k);
    expect(nullKeys.length, "this guards the null-skip below, drop it only when no default is null").toBeGreaterThan(0);
    expect(seed, "seed must not insert a null setting value").toContain("if (value === null) continue");
  });
});
