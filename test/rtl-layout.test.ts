import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sortInReadingOrder, type VisualBox } from "../src/lib/reading-order";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf-8");

interface Control {
  id: string;
  box: VisualBox;
}

const control = (id: string, top: number, left: number, right: number): Control => ({
  id,
  box: { top, left, right },
});

describe("right-to-left reading order", () => {
  it("tab order follows visual rows and inline direction", () => {
    const row = [
      control("first", 0, 0, 100),
      control("second", 0, 120, 220),
      control("below", 40, 0, 100),
    ];
    expect(sortInReadingOrder(row, (item) => item.box, "ltr").map((item) => item.id)).toEqual([
      "first",
      "second",
      "below",
    ]);
    expect(sortInReadingOrder(row, (item) => item.box, "rtl").map((item) => item.id)).toEqual([
      "second",
      "first",
      "below",
    ]);
  });

  it("handles right-aligned RTL rows from right to left", () => {
    const row = [
      control("right", 12, 200, 300),
      control("middle", 12, 100, 190),
      control("left", 12, 0, 90),
    ];
    expect(sortInReadingOrder(row, (item) => item.box, "rtl").map((item) => item.id)).toEqual([
      "right",
      "middle",
      "left",
    ]);
  });
});

describe("right-to-left layout support", () => {
  const globalsCss = read("src/app/globals.css");
  const dialog = read("src/components/common/Dialog.tsx");
  const bridge = read("src/components/bridge/Bridge.tsx");
  const bridgeCss = read("src/components/bridge/Bridge.module.css");
  const picker = read("src/components/bridge/AssetPicker.tsx");
  const pickerCss = read("src/components/bridge/AssetPicker.module.css");
  const transferList = read("src/components/transfers/TransferList.tsx");
  const transferListCss = read("src/components/transfers/TransferList.module.css");
  const evidenceCss = read("src/components/transfers/EvidenceTimeline.module.css");
  const chromeCss = read("src/components/chrome/Chrome.module.css");
  const browser = read("scripts/browser-rtl.mjs");

  it("isolates identifiers from surrounding text direction", () => {
    expect(globalsCss).toContain("unicode-bidi: isolate;");
    expect(globalsCss).toContain("inset-inline-start: var(--space-3);");
    expect(bridge).toMatch(/id="recipient"\s+dir="ltr"|id="recipient"[\s\S]{0,80}dir="ltr"/);
    expect(bridge).toMatch(/id="send-amount"[\s\S]{0,80}dir="ltr"/);
    expect(bridge).toContain('Recipient: <bdi dir="ltr">');
    expect(picker).toMatch(/<code tabIndex=\{0\} dir="ltr"/);
    expect(pickerCss).toMatch(
      /\.copyAddress code \{[^}]*direction: ltr;[^}]*unicode-bidi: isolate;/,
    );
    expect(bridgeCss).toMatch(/\.recipientField input \{[^}]*direction: ltr;/);
    expect(transferList).toContain('dir="ltr"');
    expect(transferListCss).toMatch(/\.addressMono \{[^}]*direction: ltr;/);
    expect(evidenceCss).toContain("padding-inline-start: var(--space-1);");
  });

  it("uses logical placement and direction-aware drawers", () => {
    expect(pickerCss).toContain("inset-inline: auto 0;");
    expect(pickerCss).toContain("border-inline-start-width: 1px;");
    expect(pickerCss).toContain("margin-inline-end: 2px;");
    expect(pickerCss).toContain("slideDrawerRtl");
    expect(bridgeCss).toContain("padding-inline: 5px 10px;");
  });

  it("uses explicit right-to-left selectors that survive the CSS build", () => {
    expect(globalsCss).toContain(':root[dir="rtl"] body');
    expect(chromeCss).toContain('[dir="rtl"] .navLinks[data-section="transfers"]::before');
    expect(pickerCss).toContain('[dir="rtl"] .option > svg:last-child');
    expect(pickerCss).toContain('[dir="rtl"] .dialog[data-placement="end"]');
    expect(bridgeCss).toContain('[dir="rtl"] .primary:hover:not(:disabled) > svg:last-child');
    for (const css of [globalsCss, chromeCss, pickerCss, bridgeCss])
      expect(css).not.toContain(":dir(");
  });

  it("moves dialog keyboard focus in the visible reading order", () => {
    expect(dialog).toContain("sortInReadingOrder");
    expect(dialog).toContain("getComputedStyle(dialog).direction");
    expect(dialog).toContain("event.preventDefault();");
  });

  it("covers both text directions in the focused browser smoke", () => {
    expect(browser).toContain('document.documentElement.dir = "rtl"');
    expect(browser).toContain("Tab follows the visible RTL destination order");
    expect(browser).toContain("RTL activity has no horizontal overflow");
  });
});
