import { describe, expect, it } from "vitest";
import { approvalPhaseMessage } from "../src/components/bridge/ApprovalDetails";

describe("approval phase announcements", () => {
  it("uses distinct text for preparing, wallet approval and source checking", () => {
    expect(approvalPhaseMessage("preparing")).toMatch(/Preparing/);
    expect(approvalPhaseMessage("signing")).toMatch(/Waiting for wallet approval/);
    expect(approvalPhaseMessage("pending")).toMatch(/Checking source transaction status/);
  });

  it("keeps polling in one phase on the same announcement instead of creating repeated text", () => {
    const firstPoll = approvalPhaseMessage("pending");
    const secondPoll = approvalPhaseMessage("pending");
    expect(secondPoll).toBe(firstPoll);
  });

  it("announces a real phase transition with new explanatory text", () => {
    expect(approvalPhaseMessage("signing")).not.toBe(approvalPhaseMessage("pending"));
  });
});
