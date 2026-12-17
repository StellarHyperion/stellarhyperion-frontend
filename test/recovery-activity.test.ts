import { describe, expect, it } from "vitest";
import {
  exportCheckpoint,
  importCheckpoint,
  type TransferCheckpoint,
} from "../src/contracts/checkpoint";
import { recoveryActivityHref } from "../src/lib/recovery-activity";
import { STELLAR_DEPLOYMENT, TESTNET } from "../src/config/testnet";

const checkpoint: TransferCheckpoint = {
  router: TESTNET.router,
  token: TESTNET.token,
  account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  destination: "sepolia",
  route: 1,
  bridgeAmount: "10000000",
  stage: "bridge",
  txHash: "a".repeat(64),
};

describe("Recovery record Activity link", () => {
  it("routes a canonical source hash with the checkpoint source chain identity", () => {
    expect(recoveryActivityHref(checkpoint)).toBe(
      `/transfers/${checkpoint.txHash}?asset=${checkpoint.token}&deployment=${checkpoint.router}`,
    );
    expect(recoveryActivityHref({ ...checkpoint, chain: STELLAR_DEPLOYMENT.chain })).toBe(
      `/transfers/${checkpoint.txHash}?asset=${checkpoint.token}&deployment=${checkpoint.router}`,
    );
  });

  it("omits the link when no canonical source hash is available", () => {
    expect(recoveryActivityHref({ ...checkpoint, txHash: "" })).toBeNull();
    expect(recoveryActivityHref({ ...checkpoint, txHash: "not-a-hash" })).toBeNull();
    expect(recoveryActivityHref({ ...checkpoint, txHash: "A".repeat(64) })).toBeNull();
    expect(recoveryActivityHref({ ...checkpoint, txHash: `${"a".repeat(63)}g` })).toBeNull();
  });

  it("omits the link for historical records without a supported source chain identity", () => {
    // Legacy recovery schema records have no chain field and remain readable without a link only
    // when their metadata cannot establish a canonical source hash. Other networks are omitted.
    expect(recoveryActivityHref({ ...checkpoint, chain: "stellar-mainnet" })).toBeNull();
    expect(recoveryActivityHref({ ...checkpoint, router: "not-a-contract" })).toBeNull();

    // A historical export that cannot be imported has no canonical source hash at all.
    const legacy = JSON.stringify({
      ...JSON.parse(exportCheckpoint(checkpoint)),
      router: "legacy",
    });
    expect(importCheckpoint(legacy)).toBeNull();
  });
});
