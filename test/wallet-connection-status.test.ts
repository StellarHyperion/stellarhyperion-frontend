/**
 * WalletConnectionStatus – read-only status derivation
 *
 * Verifies that deriveConnectionStatus maps every observable combination of
 * StellarWalletContext fields to the correct status kind, wallet name, network
 * label and adapter-responding flag without issuing any signature or access request.
 *
 * "unavailable" and "disconnected" are explicitly tested as distinct states:
 *   - unavailable: address is gone AND an error is present (adapter lost mid-session)
 *   - disconnected: no address AND no error (clean initial or explicitly cleared state)
 */
import { describe, expect, it } from "vitest";
import {
  deriveConnectionStatus,
  type WalletStatusInputs,
} from "../src/components/wallet/WalletConnectionStatus";

/** Build a baseline disconnected set of inputs. */
function base(): WalletStatusInputs {
  return {
    isConnecting: false,
    isConnected: false,
    isReadOnly: false,
    walletId: null,
    walletName: null,
    address: null,
    connectedAddress: null,
    networkMismatch: null,
    error: null,
  };
}

describe("deriveConnectionStatus – disconnected (clean state)", () => {
  it("returns disconnected when nothing is set", () => {
    const result = deriveConnectionStatus(base());
    expect(result.kind).toBe("disconnected");
    expect(result.walletName).toBeNull();
    expect(result.network).toBeNull();
    expect(result.adapterResponding).toBe(false);
  });

  it("returns disconnected after an explicit disconnect (no address, no error)", () => {
    const result = deriveConnectionStatus({
      ...base(),
      walletId: null,
      address: null,
      error: null,
    });
    expect(result.kind).toBe("disconnected");
    expect(result.adapterResponding).toBe(false);
  });
});

describe("deriveConnectionStatus – connecting", () => {
  it("returns connecting when isConnecting is true regardless of other fields", () => {
    const result = deriveConnectionStatus({
      ...base(),
      isConnecting: true,
      walletId: "freighter",
      walletName: "Freighter",
    });
    expect(result.kind).toBe("connecting");
    expect(result.adapterResponding).toBe(false);
    expect(result.network).toBeNull();
  });

  it("returns connecting even when walletName is not yet known", () => {
    const result = deriveConnectionStatus({ ...base(), isConnecting: true });
    expect(result.kind).toBe("connecting");
    expect(result.walletName).toBeNull();
  });
});

describe("deriveConnectionStatus – connected", () => {
  it("returns connected with the wallet name and Stellar Testnet when network matches", () => {
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: true,
      walletId: "freighter",
      walletName: "Freighter",
      address: "GABC1234",
      connectedAddress: "GABC1234",
      networkMismatch: null,
    });
    expect(result.kind).toBe("connected");
    expect(result.walletName).toBe("Freighter");
    expect(result.network).toBe("Stellar Testnet");
    expect(result.adapterResponding).toBe(true);
  });

  it("returns connected for every supported wallet adapter", () => {
    const wallets = [
      { id: "freighter", name: "Freighter" },
      { id: "albedo", name: "Albedo" },
      { id: "xbull", name: "xBull" },
      { id: "lobstr", name: "LOBSTR" },
    ];
    for (const { id, name } of wallets) {
      const result = deriveConnectionStatus({
        ...base(),
        isConnected: true,
        walletId: id,
        walletName: name,
        address: "GABC",
        connectedAddress: "GABC",
        networkMismatch: null,
      });
      expect(result.kind).toBe("connected");
      expect(result.walletName).toBe(name);
    }
  });
});

describe("deriveConnectionStatus – network-error", () => {
  it("returns network-error when connected but networkMismatch is set", () => {
    const mismatch = "Switch Freighter to Stellar Testnet before signing.";
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: true,
      walletId: "freighter",
      walletName: "Freighter",
      address: "GABC",
      connectedAddress: "GABC",
      networkMismatch: mismatch,
    });
    expect(result.kind).toBe("network-error");
    expect(result.network).toBe(mismatch);
    expect(result.adapterResponding).toBe(true);
    expect(result.walletName).toBe("Freighter");
  });

  it("carries the full mismatch message verbatim", () => {
    const mismatch = "Switch LOBSTR to Stellar Testnet before signing.";
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: true,
      walletId: "lobstr",
      walletName: "LOBSTR",
      address: "GDEF",
      connectedAddress: "GDEF",
      networkMismatch: mismatch,
    });
    expect(result.network).toBe(mismatch);
  });
});

describe("deriveConnectionStatus – read-only", () => {
  it("returns read-only when viewing an address without a live wallet connection", () => {
    const result = deriveConnectionStatus({
      ...base(),
      isReadOnly: true,
      address: "GINSPECT1234",
      walletId: null,
      walletName: null,
      connectedAddress: null,
    });
    expect(result.kind).toBe("read-only");
    expect(result.walletName).toBeNull();
    expect(result.network).toBeNull();
    expect(result.adapterResponding).toBe(false);
  });

  it("returns read-only when a connected wallet views a different address", () => {
    // isReadOnly is set by the context when viewedAddress !== connectedAddress (or no walletId)
    const result = deriveConnectionStatus({
      ...base(),
      isReadOnly: true,
      address: "GVIEWED",
      connectedAddress: "GCONNECTED",
      walletId: "freighter",
      walletName: "Freighter",
    });
    expect(result.kind).toBe("read-only");
  });
});

describe("deriveConnectionStatus – unavailable (adapter lost mid-session)", () => {
  it("returns unavailable when address is gone AND an error message is present", () => {
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: false,
      isReadOnly: false,
      address: null,
      connectedAddress: null,
      walletId: null,
      error:
        "Your Stellar wallet account changed or disconnected. Reconnect before reviewing or signing.",
    });
    expect(result.kind).toBe("unavailable");
    expect(result.adapterResponding).toBe(false);
    expect(result.network).toBeNull();
  });

  it("is distinct from disconnected: unavailable has an error, disconnected does not", () => {
    const unavailable = deriveConnectionStatus({
      ...base(),
      address: null,
      error: "Account changed.",
    });
    const disconnected = deriveConnectionStatus({
      ...base(),
      address: null,
      error: null,
    });
    expect(unavailable.kind).toBe("unavailable");
    expect(disconnected.kind).toBe("disconnected");
  });

  it("carries the wallet name when the adapter was previously identified", () => {
    const result = deriveConnectionStatus({
      ...base(),
      address: null,
      walletId: "freighter",
      walletName: "Freighter",
      error: "Extension removed.",
    });
    expect(result.kind).toBe("unavailable");
    expect(result.walletName).toBe("Freighter");
  });
});

describe("deriveConnectionStatus – no signature or state mutation", () => {
  it("is a pure function: same inputs always produce the same output", () => {
    const inputs: WalletStatusInputs = {
      ...base(),
      isConnected: true,
      walletId: "albedo",
      walletName: "Albedo",
      address: "GALBEDO",
      connectedAddress: "GALBEDO",
      networkMismatch: null,
      error: null,
    };
    const a = deriveConnectionStatus(inputs);
    const b = deriveConnectionStatus(inputs);
    expect(a).toEqual(b);
  });

  it("does not mutate the input object", () => {
    const inputs = base();
    const frozen = Object.freeze({ ...inputs });
    // Should not throw even with a frozen input
    expect(() => deriveConnectionStatus(frozen)).not.toThrow();
  });
});
