import { describe, expect, it } from "vitest";
import { detectWalletReturn, type WalletReturnSnapshot } from "../src/wallets/stellar/return";

const idle: WalletReturnSnapshot = {
  pickerOpen: false,
  isConnecting: false,
  authorizing: false,
  connectionFailed: false,
  isConnected: false,
  pendingSigning: false,
};

describe("wallet return guidance", () => {
  it("does not report a return for an inactive wallet state", () => {
    expect(detectWalletReturn(idle, idle)).toBeNull();
  });

  it("reports a still-pending connection without treating visibility as approval", () => {
    const before = { ...idle, pickerOpen: true, authorizing: true };
    const notice = detectWalletReturn(before, before);
    expect(notice?.state).toBe("connection-pending");
    expect(notice?.message).toMatch(/does not approve the connection/i);
  });

  it("reports a cancelled connection after the adapter rejects", () => {
    const before = { ...idle, pickerOpen: true, isConnecting: true, authorizing: true };
    const after = { ...idle, pickerOpen: true, connectionFailed: true };
    const notice = detectWalletReturn(before, after);
    expect(notice?.state).toBe("connection-failed");
    expect(notice?.message).toMatch(/No account was connected/i);
  });

  it("reports a still-pending signature without treating a return as approval", () => {
    const before = { ...idle, isConnected: true, pendingSigning: true };
    const notice = detectWalletReturn(before, before);
    expect(notice?.state).toBe("signing-pending");
    expect(notice?.message).toMatch(/does not approve the transaction/i);
  });

  it("reports a cancelled signature request when no approval arrived", () => {
    const before = { ...idle, isConnected: true, pendingSigning: true };
    const after = { ...idle, isConnected: true };
    const notice = detectWalletReturn(before, after);
    expect(notice?.state).toBe("cancelled");
    expect(notice?.message).toMatch(/No wallet approval was received/i);
  });

  it("reports a returned signature without claiming visibility approved it", () => {
    const before = { ...idle, isConnected: true, pendingSigning: true };
    const after = {
      ...idle,
      isConnected: true,
      signingOutcome: "approved" as const,
    };
    const notice = detectWalletReturn(before, after);
    expect(notice?.state).toBe("signed");
    expect(notice?.message).toMatch(/Verification and submission checks/i);
  });

  it("reports a cancelled selection when the picker closes without an account", () => {
    const before = { ...idle, pickerOpen: true };
    const notice = detectWalletReturn(before, idle);
    expect(notice?.state).toBe("cancelled");
  });

  it("reports a confirmed connection only from existing confirmed state", () => {
    const before = { ...idle, pickerOpen: true, authorizing: true };
    const after = { ...idle, isConnected: true };
    const notice = detectWalletReturn(before, after);
    expect(notice?.state).toBe("connected");
    expect(notice?.message).toMatch(/did not approve the connection by itself/i);
  });
});
