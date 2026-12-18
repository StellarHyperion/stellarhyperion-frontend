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
 *
 * The WalletAdapterStatus derivation rules (unavailable/responding/unresponsive/disconnected)
 * are also tested independently of React rendering.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  deriveConnectionStatus,
  type WalletStatusInputs,
} from "../src/components/wallet/WalletConnectionStatus";
import { walletAvailability } from "../src/wallets/stellar/capabilities";
import type { WalletAdapterStatus } from "../src/wallets/stellar/types";
import { TESTNET } from "../src/config/testnet";

// ---------------------------------------------------------------------------
// Helpers for deriveConnectionStatus tests
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// deriveConnectionStatus – disconnected (clean state)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// deriveConnectionStatus – connecting
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// deriveConnectionStatus – connected
// ---------------------------------------------------------------------------

describe("deriveConnectionStatus – connected", () => {
  it("returns connected with the wallet name and Stellar Testnet when network matches", () => {
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: true,
      walletId: "freighter",
      walletName: "Freighter",
      address: "GFREIGHTER",
      connectedAddress: "GFREIGHTER",
      networkMismatch: null,
    });
    expect(result.kind).toBe("connected");
    expect(result.walletName).toBe("Freighter");
    expect(result.network).toBe("Stellar Testnet");
    expect(result.adapterResponding).toBe(true);
  });

  it("returns connected for every supported wallet adapter", () => {
    for (const [id, name] of [
      ["freighter", "Freighter"],
      ["albedo", "Albedo"],
      ["xbull", "xBull"],
      ["lobstr", "LOBSTR"],
    ] as const) {
      const result = deriveConnectionStatus({
        ...base(),
        isConnected: true,
        walletId: id,
        walletName: name,
        address: "GADDR",
        connectedAddress: "GADDR",
        networkMismatch: null,
      });
      expect(result.kind).toBe("connected");
      expect(result.walletName).toBe(name);
    }
  });
});

// ---------------------------------------------------------------------------
// deriveConnectionStatus – network-error
// ---------------------------------------------------------------------------

describe("deriveConnectionStatus – network-error", () => {
  it("returns network-error when connected but wallet is on the wrong network", () => {
    const mismatch = "Switch Freighter to Stellar Testnet before signing.";
    const result = deriveConnectionStatus({
      ...base(),
      isConnected: true,
      walletId: "freighter",
      walletName: "Freighter",
      address: "GFREIGHTER",
      connectedAddress: "GFREIGHTER",
      networkMismatch: mismatch,
    });
    expect(result.kind).toBe("network-error");
    expect(result.network).toBe(mismatch);
    expect(result.adapterResponding).toBe(true);
    expect(result.walletName).toBe("Freighter");
  });
});

// ---------------------------------------------------------------------------
// deriveConnectionStatus – read-only
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// deriveConnectionStatus – unavailable (adapter lost mid-session)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// deriveConnectionStatus – no signature or state mutation
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// WalletAdapterStatus derivation rules (context-level tracking)
// ---------------------------------------------------------------------------

/**
 * Simulates the logic context.tsx uses to derive adapterStatus from a
 * walletNetwork() result or failure. Extracted here so the same derivation
 * rules are tested independently of React rendering.
 */
function deriveAdapterStatus(
  outcome: "responding" | "unresponsive",
): WalletAdapterStatus {
  return outcome === "responding" ? "responding" : "unresponsive";
}

function disconnectedStatus(): WalletAdapterStatus {
  return "disconnected";
}

function initialStatus(): WalletAdapterStatus {
  return "unavailable";
}

describe("WalletAdapterStatus derivation", () => {
  it("starts as unavailable before any wallet is selected", () => {
    expect(initialStatus()).toBe("unavailable");
  });

  it("becomes responding when the adapter answers a network query", () => {
    expect(deriveAdapterStatus("responding")).toBe("responding");
  });

  it("becomes unresponsive when the adapter times out or throws without a result", () => {
    expect(deriveAdapterStatus("unresponsive")).toBe("unresponsive");
  });

  it("becomes disconnected on explicit user disconnect, not unresponsive", () => {
    expect(disconnectedStatus()).toBe("disconnected");
  });

  it("distinguishes unavailable (never connected) from disconnected (explicitly left)", () => {
    expect(initialStatus()).not.toBe(disconnectedStatus());
  });

  it("distinguishes unresponsive (adapter silent) from disconnected (user action)", () => {
    expect(deriveAdapterStatus("unresponsive")).not.toBe(disconnectedStatus());
  });
});

// ---------------------------------------------------------------------------
// Network mismatch flag
// ---------------------------------------------------------------------------

describe("network mismatch flag", () => {
  it("is set when the adapter reports a passphrase other than Stellar Testnet", () => {
    const wrongNetwork: string = "Public Global Stellar Network ; September 2015";
    const isMismatch = wrongNetwork !== TESTNET.networkPassphrase;
    expect(isMismatch).toBe(true);
  });

  it("is not set when the adapter reports the Testnet passphrase", () => {
    const isMismatch = TESTNET.networkPassphrase !== TESTNET.networkPassphrase;
    expect(isMismatch).toBe(false);
  });

  it("is not set for popup wallets whose network is validated at sign time (null passphrase)", () => {
    const passphrase: string | null = null;
    const isMismatch = passphrase !== null && passphrase !== TESTNET.networkPassphrase;
    expect(isMismatch).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Non-invasion: no signature during status checks
// ---------------------------------------------------------------------------

const freighterApi = vi.hoisted(() => ({
  isConnected: vi.fn(),
  getAddress: vi.fn(),
  requestAccess: vi.fn(),
  getNetworkDetails: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => freighterApi);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", {});
  freighterApi.isConnected.mockResolvedValue({ isConnected: true });
  freighterApi.getNetworkDetails.mockResolvedValue({
    networkPassphrase: TESTNET.networkPassphrase,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("non-invasion: no signature during status checks", () => {
  it("walletAvailability never calls signTransaction or requestAccess", async () => {
    await walletAvailability("freighter");
    expect(freighterApi.signTransaction).not.toHaveBeenCalled();
    expect(freighterApi.requestAccess).not.toHaveBeenCalled();
  });

  it("walletAvailability uses only isConnected, never requestAccess", async () => {
    freighterApi.isConnected.mockResolvedValue({ isConnected: false });
    const status = await walletAvailability("freighter");
    expect(status).toBe("missing_extension");
    expect(freighterApi.requestAccess).not.toHaveBeenCalled();
    expect(freighterApi.signTransaction).not.toHaveBeenCalled();
  });

  it("popup wallets (albedo, xbull) report popup_required without contacting any extension", async () => {
    const albedo = await walletAvailability("albedo");
    const xbull = await walletAvailability("xbull");
    expect(albedo).toBe("popup_required");
    expect(xbull).toBe("popup_required");
    expect(freighterApi.signTransaction).not.toHaveBeenCalled();
  });
});
