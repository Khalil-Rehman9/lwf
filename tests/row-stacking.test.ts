import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

describe("table rows keep an open menu above the rows below", () => {
  const table = read("components/rc/table.tsx");
  it("row is positioned and rises while a details menu is open", () => {
    expect(table, "row must be relative so z-index applies").toMatch(/<tr [^>]*className=\{`[^`]*\brelative\b/);
    expect(table, "row with an open menu must rise above later rows").toContain("has-[details[open]]:z-30");
  });
  it("row rises while an inline form inside it has focus", () => {
    expect(table, "focused row must rise above later rows").toContain("focus-within:z-30");
  });
  it("lead menus rise with their own stacking level", () => {
    const controls = read("app/(app)/leads/_components/controls.tsx");
    expect(controls, "call menu rises when open").toContain("open:z-30");
    expect(controls, "consent source form rises while asking").toContain('ask ? "z-30"');
  });
});
