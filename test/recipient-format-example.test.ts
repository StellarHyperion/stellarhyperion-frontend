import { describe, expect, it } from "vitest";
import { DESTINATIONS } from "../src/config/testnet";
import { validateRecipient } from "../src/contracts/stellar";
import { RECIPIENT_FORMAT_EXAMPLES, shouldShowRecipientExample } from "../src/lib/recipient-format";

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
});
