import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Selectable monospace proof blocks", () => {
  it("keeps long proof details wrappable, selectable, and print-safe", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/components/transfers/EvidenceTimeline.module.css"),
      "utf8",
    );
    expect(css).toContain("font-family: var(--face-mono)");
    expect(css).toContain("overflow-wrap: anywhere");
    expect(css).toContain("user-select: text");
    expect(css).toContain("@media print");

    const detailPage = readFileSync(
      resolve(process.cwd(), "src/app/transfers/[txHash]/page.tsx"),
      "utf8",
    );
    expect(detailPage).toContain('overflowWrap: "anywhere"');
    expect(detailPage).toContain('userSelect: "text"');
  });
});
