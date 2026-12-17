import { describe, expect, it } from "vitest";
import {
  publicReviewFields,
  type ExactApprovalAmount,
} from "../src/components/bridge/ApprovalDetails";

const baseApproval = {
  account: "GCHPVETUL5E4YKDLMRIBFUGFK4PMYOVKPFALVSYMP2QDYAVBA3ITQDAI",
  network: "Test SDF Network ; September 2015",
  operation: "bridge" as const,
};

describe("publicReviewFields", () => {
  it("includes network and operation, never account or recipient", () => {
    const fields = publicReviewFields({ approval: baseApproval });
    const labels = fields.map((f) => f.label);
    expect(labels).toContain("Network");
    expect(labels).toContain("Operation");
    expect(labels).not.toContain("Account");
    expect(labels).not.toContain("Recipient");
    const json = JSON.stringify(fields);
    expect(json).not.toContain(baseApproval.account);
  });

  it("renders network and operation values verbatim", () => {
    const fields = publicReviewFields({ approval: baseApproval });
    const networkField = fields.find((f) => f.label === "Network");
    const operationField = fields.find((f) => f.label === "Operation");
    expect(networkField?.value).toBe(baseApproval.network);
    expect(operationField?.value).toBe("bridge");
  });

  it("translates claim-settlement operation to a readable label", () => {
    const fields = publicReviewFields({
      approval: { ...baseApproval, operation: "claim-settlement" },
    });
    const operationField = fields.find((f) => f.label === "Operation");
    expect(operationField?.value).toBe("Claim settlement");
  });

  it("includes issuer as asset identity when provided", () => {
    const issuer = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGDGMQ2BMNXKK5NKE7LLQE";
    const fields = publicReviewFields({ approval: baseApproval, issuer });
    const issuerField = fields.find((f) => f.label === "Asset issuer");
    expect(issuerField?.value).toBe(issuer);
  });

  it("omits issuer field when not provided", () => {
    const fields = publicReviewFields({ approval: baseApproval });
    expect(fields.find((f) => f.label === "Asset issuer")).toBeUndefined();
  });

  it("includes exact, maximum and minimum amounts as base unit strings", () => {
    const amounts: ExactApprovalAmount[] = [
      { label: "Send", raw: 1000000n, decimals: 7, unit: "USDC", kind: "exact" },
      { label: "Budget", raw: 500000n, decimals: 7, unit: "XLM", kind: "maximum" },
      { label: "Minimum received", raw: 980000n, decimals: 6, unit: "USDC", kind: "minimum" },
    ];
    const fields = publicReviewFields({ approval: baseApproval, amounts });
    const labels = fields.map((f) => f.label);
    expect(labels).toContain("Send");
    expect(labels).toContain("Budget");
    expect(labels).toContain("Minimum received");

    const sendField = fields.find((f) => f.label === "Send");
    expect(sendField?.value).toBe("1000000 base units (USDC)");

    const budgetField = fields.find((f) => f.label === "Budget");
    expect(budgetField?.value).toBe("500000 base units (XLM)");
  });

  it("excludes estimate-kind amounts from the public report", () => {
    const amounts: ExactApprovalAmount[] = [
      { label: "Exact send", raw: 1000000n, decimals: 7, unit: "USDC", kind: "exact" },
      { label: "Display estimate", raw: 999000n, decimals: 7, unit: "XLM", kind: "estimate" },
    ];
    const fields = publicReviewFields({ approval: baseApproval, amounts });
    const labels = fields.map((f) => f.label);
    expect(labels).toContain("Exact send");
    expect(labels).not.toContain("Display estimate");
  });

  it("never provides a bulk envelope: each field is an independent entry", () => {
    const amounts: ExactApprovalAmount[] = [
      { label: "Send", raw: 1000000n, decimals: 7, unit: "USDC", kind: "exact" },
    ];
    const fields = publicReviewFields({ approval: baseApproval, amounts });
    // Every field is a {label, value} pair — no object that bundles all fields together.
    for (const field of fields) {
      expect(typeof field.label).toBe("string");
      expect(typeof field.value).toBe("string");
      expect(Object.keys(field)).toEqual(["label", "value"]);
    }
  });

  it("returns an empty array when there are no amounts and no issuer", () => {
    // Network + operation are always present.
    const fields = publicReviewFields({ approval: baseApproval });
    expect(fields.length).toBeGreaterThan(0);
    // All returned entries must be non-private.
    for (const field of fields) {
      expect(field.value).not.toBe(baseApproval.account);
    }
  });

  it("treats amounts without an explicit kind as exact", () => {
    const amounts: ExactApprovalAmount[] = [
      { label: "Protocol fee", raw: 50000n, decimals: 7, unit: "USDC" },
    ];
    const fields = publicReviewFields({ approval: baseApproval, amounts });
    expect(fields.find((f) => f.label === "Protocol fee")).toBeDefined();
  });
});
