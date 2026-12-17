import { describe, expect, it } from "vitest";
import {
  buildTransferDetailHref,
  buildTransfersHref,
  readTransfersReturnHref,
} from "../src/lib/transfer-filters";

const ASSET = "0x1111111111111111111111111111111111111111";
const DEPLOYMENT = "0x2222222222222222222222222222222222222222";
const TX_HASH = "a".repeat(64);

describe("Activity filter preservation across transfer detail navigation", () => {
  it("preserves two validated filters in detail and back-to-history URLs", () => {
    const detailHref = buildTransferDetailHref(TX_HASH, {
      asset: ASSET,
      deployment: DEPLOYMENT,
    });
    expect(detailHref).toBe(`/transfers/${TX_HASH}?asset=${ASSET}&deployment=${DEPLOYMENT}`);

    const query = detailHref.slice(detailHref.indexOf("?"));
    expect(readTransfersReturnHref(query)).toBe(
      `/transfers?asset=${ASSET}&deployment=${DEPLOYMENT}`,
    );
  });

  it("falls back safely to /transfers on direct detail visits or invalid query params", () => {
    expect(readTransfersReturnHref("")).toBe("/transfers");
    expect(readTransfersReturnHref("?asset=not-a-valid-asset")).toBe("/transfers");
    expect(buildTransfersHref({})).toBe("/transfers");
  });
});
