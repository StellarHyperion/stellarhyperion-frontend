import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESTINATIONS } from "../src/config/testnet";
import { validateRecipient } from "../src/contracts/stellar";
import { RECIPIENT_FORMAT_EXAMPLES, shouldShowRecipientExample } from "../src/lib/recipient-format";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf-8");

describe("destination recipient format examples", () => {
  it("gives one copy-safe example for every supported address format", () => {
    expect(RECIPIENT_FORMAT_EXAMPLES).toHaveLength(1);
    for (const { example } of RECIPIENT_FORMAT_EXAMPLES) {
      expect(example).toBe(example.toLowerCase());
      expect(example).not.toMatch(/^0x0{40}$/);
      for (const destination of DESTINATIONS) {
        expect(validateRecipient(example, destination.key)).toBe(example);
      }
    }
  });

  it("shows the empty-field example only until the user types", () => {
    expect(shouldShowRecipientExample("", false)).toBe(true);
    expect(shouldShowRecipientExample("", true)).toBe(false);
    expect(shouldShowRecipientExample("0", false)).toBe(false);
    expect(shouldShowRecipientExample(`0x${"a".repeat(40)}`, false)).toBe(false);
  });

  it("renders the hint beside the empty field without filling the input", () => {
    const bridge = read("src/components/bridge/Bridge.tsx");
    const bridgeCss = read("src/components/bridge/Bridge.module.css");
    expect(bridge).toContain("shouldShowRecipientExample(recipient, locked)");
    expect(bridge).toContain('id="recipient-format-example"');
    expect(bridge).toContain("Not your wallet:");
    expect(bridge).toContain('<code dir="ltr">{example}</code>');
    expect(bridge).toContain('placeholder="0x..."');
    expect(bridge).toContain("value={recipient}");
    expect(bridge).not.toContain("setRecipient(example)");
    expect(bridgeCss).toMatch(/\.recipientExample code \{[^}]*user-select: all;/);
  });
});
