import { describe, expect, it } from "vitest";
import { validateAmount } from "../src/lib/amount-validation";
import { normalizePastedAmount } from "../src/lib/amount-paste";

describe("normalizePastedAmount", () => {
  it.each([
    ["1.25", "1.25"],
    [" 1.25 ", "1.25"],
    ["1.25\\n", "1.25"],
    ["1.25\\r\\n", "1.25"],
    ["1.25\\n\\n", "1.25"],
    ["0.0000001\\r\\n", "0.0000001"],
  ])("normalizes one amount without changing its value: %j", (raw, expected) => {
    expect(normalizePastedAmount(raw)).toBe(expected);
  });

  it.each([
    "1.25\\n2.50",
    "1.25\\r\\n2.50",
    "1.25 2.50",
    "1.25,2.50",
    "1.25\\n\\n2.50",
    "",
    "1.12345678",
    "-1.25",
  ])("rejects ambiguous or invalid pasted values: %j", (raw) => {
    expect(normalizePastedAmount(raw)).toBeNull();
  });
});

describe("validateAmount", () => {
  it("keeps exact integer units without normalizing the input", () => {
    expect(validateAmount("1.0000001")).toEqual({ valid: true, units: 10000001n });
  });
  it("reports precision and empty-input errors", () => {
    expect(validateAmount("1.00000001")).toMatchObject({ valid: false });
    expect(validateAmount("")).toEqual({ valid: false, message: "Enter an amount to send." });
  });
  it("rejects zero and values beyond the Stellar asset limit", () => {
    expect(validateAmount("0")).toEqual({
      valid: false,
      message: "Enter an amount greater than zero.",
    });
    expect(validateAmount("922337203685.4775808")).toEqual({
      valid: false,
      message: "Amount exceeds Stellar's asset limit.",
    });
  });
});
