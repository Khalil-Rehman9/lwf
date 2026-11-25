import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

describe("landmarks and skip link", () => {
  const layout = read("app/(app)/layout.tsx");
  it("shell has a skip link that targets the main landmark", () => {
    expect(layout, "skip link points at main-content").toContain('href="#main-content"');
    expect(layout, "skip link is hidden until focused").toMatch(/Skip to content/);
    expect(layout, "skip link is visually hidden by default").toContain("sr-only focus:not-sr-only");
    expect(layout, "main carries the target id").toMatch(/<main id="main-content"/);
  });
  it("Tal page is wrapped in a main landmark with a heading", () => {
    const tal = read("app/tal/page.tsx");
    expect(tal, "main landmark with id").toMatch(/<main id="main-content"/);
    expect(tal, "closes main").toContain("</main>");
    expect(tal, "page heading").toMatch(/<h1 /);
  });
});

describe("tap targets on small screens", () => {
  it("buttons, chips, switches and segments are 44px high below md", () => {
    expect(read("components/rc/button.tsx"), "sm and md buttons").toMatch(/sm: "[^"]*max-md:min-h-11[^"]*", md: "[^"]*max-md:min-h-11/);
    expect(read("components/rc/button.tsx"), "segments").toContain("max-md:min-h-11 rounded-[6px]");
    expect(read("components/rc/pill.tsx"), "filter chips").toContain("max-md:min-h-11 max-md:min-w-11");
    expect(read("components/rc/switch.tsx"), "flag switches").toContain("max-md:min-h-11 max-md:min-w-11");
    expect(read("app/(app)/leads/_components/controls.tsx"), "Show button").toContain("max-md:h-11 max-md:min-w-11");
  });
  it("bell, Script test radios and play button are 44px below md", () => {
    expect(read("components/shell/header.tsx"), "notification bell").toContain("max-md:h-11 max-md:w-11");
    expect(read("app/(app)/settings/page.tsx"), "Script A/B radios in Script tests").toContain("max-md:h-11 max-md:w-11");
    expect(read("components/rc/player.tsx"), "play button").toContain("max-md:size-11");
  });
  it("Tal page controls are 44px", () => {
    const tal = read("app/tal/page.tsx");
    expect(tal, "Day/List toggle").toContain("h-11 min-w-11");
    expect(tal, "home link").toContain("min-h-11");
  });
});

describe("Leads table fits 1280px without hiding Call", () => {
  const leads = read("app/(app)/leads/page.tsx");
  it("Call cell is sticky at the right edge", () => {
    expect(leads, "Call stays reachable when the table scrolls").toMatch(/<Td align="right" className="sticky right-0 bg-rc-surface[^"]*"><CallMenu/);
  });
  it("wide columns are capped", () => {
    expect(leads, "homeowner column capped").toContain("max-w-[160px]");
    expect(leads, "value column capped").toContain("max-w-[150px]");
    expect(leads, "eligibility column narrow").toContain("min-w-[200px]");
  });
});

describe("errors are announced", () => {
  it("availability save errors use role=alert", () => {
    expect(read("app/(app)/calendar/availability/editor.tsx"), "failed save is an alert").toContain('role={msg && !msg.ok ? "alert" : "status"}');
  });
});

describe("same label, same window for call stats", () => {
  it("Settings names the window next to the booked rate and the minutes", () => {
    const s = read("app/(app)/settings/page.tsx");
    expect(s, "booked rate window").toContain("calls · last 30 days");
    expect(s, "minutes window").toContain("this month (");
  });
  it("Calls names its range next to the booked rate and counts finished calls only", () => {
    expect(read("app/(app)/calls/page.tsx"), "range beside booked rate").toContain("Booked rate by script · {rangeLabel.toLowerCase()}");
    expect(read("lib/queries.ts"), "denominator is finished calls").toContain("count(*) filter (where ${schema.call.status} = 'ended')");
  });
});
