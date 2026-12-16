import { describe, expect, it } from "vitest";
import {
  approvalPhaseMessage,
  shouldAnnounceApprovalPhase,
} from "../src/components/bridge/ApprovalDetails";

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
    expect(shouldAnnounceApprovalPhase(null, firstPoll)).toBe(true);
    expect(shouldAnnounceApprovalPhase(firstPoll, secondPoll)).toBe(false);
  });

  it("announces a real phase transition with new explanatory text", () => {
    const signing = approvalPhaseMessage("signing");
    const pending = approvalPhaseMessage("pending");
    expect(signing).not.toBe(pending);
    expect(shouldAnnounceApprovalPhase(signing, pending)).toBe(true);
  });
});
