import { describe, expect, it } from "vitest";
import { readTransferFilters } from "../src/lib/transfer-filters";
const ASSET = "0x" + "1".repeat(40);
const ROUTER = "0x" + "4".repeat(40);
describe("dbg2", () => {
  it("reads", () => {
    process.stdout.write("R1 " + JSON.stringify(readTransferFilters(`?asset=${ASSET}&deployment=${ROUTER}`)) + "\n");
    process.stdout.write("R2 " + JSON.stringify(readTransferFilters(`?asset=${ASSET}&deployment=${ROUTER}&utm_source=newsletter`)) + "\n");
    process.stdout.write("R3 " + JSON.stringify(readTransferFilters("?asset=" + ASSET + "&deployment=" + ROUTER + "&page=3")) + "\n");
  });
});
