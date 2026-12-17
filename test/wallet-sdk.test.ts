import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Account, Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { TESTNET } from "../src/config/testnet";
import {
  createGenerationTracker,
  createSigningCoordinator,
  WALLET_SIGN_TIMEOUT_MS,
  validateStellarAddress,
  walletAddress,
  walletNetwork,
  walletCurrentAddress,
  walletSign,
} from "../src/wallets/stellar/sdk";
import {
  assertSigningAuthorized,
  assertWalletNetwork,
  verifyWalletSignature,
  WalletSigningError,
} from "../src/wallets/stellar/signature";
import {
  withTimeout,
  WalletTimeoutError,
  WalletSigningUncertainError,
} from "../src/wallets/stellar/timeout";

function stalled<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

const api = vi.hoisted(() => ({
  freighter: {
    isConnected: vi.fn(),
    getAddress: vi.fn(),
    requestAccess: vi.fn(),
    getNetworkDetails: vi.fn(),
    signTransaction: vi.fn(),
  },
  albedo: { publicKey: vi.fn(), tx: vi.fn() },
  xbull: { connect: vi.fn(), sign: vi.fn(), closeConnections: vi.fn() },
  lobstr: {
    isConnected: vi.fn(),
    getPublicKey: vi.fn(),
    signTransaction: vi.fn(),
    getConnectedWallet: vi.fn(),
  },
}));
vi.mock("@stellar/freighter-api", () => api.freighter);
vi.mock("@albedo-link/intent", () => ({ default: api.albedo }));
vi.mock("@creit.tech/xbull-wallet-connect", () => ({
  xBullWalletConnect: class {
    connect = api.xbull.connect;
    sign = api.xbull.sign;
    closeConnections = api.xbull.closeConnections;
  },
}));
vi.mock("@lobstrco/signer-extension-api", () => api.lobstr);
const signer = Keypair.random();
function envelope() {
  const tx = new TransactionBuilder(new Account(signer.publicKey(), "0"), {
    fee: "100",
    networkPassphrase: TESTNET.networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: "1",
      }),
    )
    .setTimeout(60)
    .build();
  const original = tx.toXdr();
  tx.sign(signer);
  return { original, signed: tx.toXdr() };
}
beforeEach(() => {
  vi.clearAllMocks();
  api.freighter.isConnected.mockResolvedValue({ isConnected: true });
  api.freighter.getAddress.mockResolvedValue({ address: signer.publicKey() });
  api.freighter.requestAccess.mockResolvedValue({ address: signer.publicKey() });
  api.freighter.getNetworkDetails.mockResolvedValue({
    networkPassphrase: TESTNET.networkPassphrase,
  });
  api.lobstr.isConnected.mockResolvedValue(true);
  api.lobstr.getPublicKey.mockResolvedValue(signer.publicKey());
  api.lobstr.getConnectedWallet.mockResolvedValue({
    publicKey: signer.publicKey(),
    network: "stellar",
  });
});
describe("Direct Stellar wallet adapters", () => {
  it("detects a changed Freighter account without requesting access", async () => {
    const changed = Keypair.random().publicKey();
    api.freighter.getAddress.mockResolvedValue({ address: changed });
    expect(await walletCurrentAddress("freighter")).toBe(changed);
    expect(api.freighter.requestAccess).not.toHaveBeenCalled();
  });
  it("detects a changed LOBSTR account and reports unsupported silent popup checks", async () => {
    const changed = Keypair.random().publicKey();
    api.lobstr.getPublicKey.mockResolvedValue(changed);
    expect(await walletCurrentAddress("lobstr")).toBe(changed);
    expect(await walletCurrentAddress("albedo")).toBeUndefined();
    expect(await walletCurrentAddress("xbull")).toBeUndefined();
    expect(api.albedo.publicKey).not.toHaveBeenCalled();
    expect(api.xbull.connect).not.toHaveBeenCalled();
  });
  it("reports a removed extension as disconnected without opening a prompt", async () => {
    api.freighter.isConnected.mockResolvedValue({ isConnected: false });
    expect(await walletCurrentAddress("freighter")).toBeNull();
    expect(api.freighter.getAddress).not.toHaveBeenCalled();
    expect(api.freighter.requestAccess).not.toHaveBeenCalled();
  });
  it("releases signing ownership when an adapter throws before returning a promise", async () => {
    const coordinator = createSigningCoordinator();
    await expect(
      coordinator.run({ operation: "bridge", account: signer.publicKey() }, () => {
        throw new Error("Extension context invalidated.");
      }),
    ).rejects.toThrow("Extension context invalidated");
    expect(coordinator.pending).toBeNull();
    await expect(
      coordinator.run({ operation: "bridge", account: signer.publicKey() }, () =>
        Promise.resolve("available"),
      ),
    ).resolves.toBe("available");
  });

  it("does not open an adapter request when disconnected before signing starts", async () => {
    const coordinator = createSigningCoordinator();
    const action = vi.fn(() => Promise.resolve("unused"));
    const outstanding = coordinator.run(
      { operation: "transaction", account: signer.publicKey() },
      action,
    );
    coordinator.abandon(new Error("Disconnected"));
    await expect(outstanding).rejects.toThrow("Disconnected");
    expect(action).not.toHaveBeenCalled();
    expect(coordinator.pending).toBeNull();
  });

  it("prevents a late account preflight from opening a cancelled signature prompt", async () => {
    let finishPreflight!: (value: { address: string }) => void;
    api.freighter.getAddress.mockReturnValue(
      new Promise((resolve) => {
        finishPreflight = resolve;
      }),
    );
    const preflightStarted = vi.waitFor(() => {
      expect(api.freighter.getAddress).toHaveBeenCalled();
    });
    const coordinator = createSigningCoordinator();
    const outstanding = coordinator.run(
      { operation: "transaction", account: signer.publicKey() },
      (signal) =>
        walletSign("freighter", envelope().original, signer.publicKey(), undefined, signal),
    );
    await preflightStarted;
    coordinator.abandon(new Error("Disconnected during preflight"));
    await expect(outstanding).rejects.toThrow("Disconnected during preflight");
    finishPreflight({ address: signer.publicKey() });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.freighter.getNetworkDetails).not.toHaveBeenCalled();
    expect(api.freighter.signTransaction).not.toHaveBeenCalled();
    expect(coordinator.pending).toBeNull();
  });

  it("discards a cancelled signature while a new request owns the signing controls", async () => {
    let finishOld!: (value: string) => void;
    let finishNew!: (value: string) => void;
    const coordinator = createSigningCoordinator();
    const first = coordinator.run(
      { operation: "conversion", account: signer.publicKey() },
      () => new Promise<string>((resolve) => (finishOld = resolve)),
    );
    await Promise.resolve();
    coordinator.abandon(new Error("Stopped waiting"));
    await expect(first).rejects.toThrow("Stopped waiting");
    const second = coordinator.run(
      { operation: "bridge", account: signer.publicKey() },
      () => new Promise<string>((resolve) => (finishNew = resolve)),
    );
    await Promise.resolve();
    finishOld("stale signature");
    await Promise.resolve();
    expect(coordinator.pending?.operation).toBe("bridge");
    finishNew("new signature");
    await expect(second).resolves.toBe("new signature");
    expect(coordinator.pending).toBeNull();
  });

  it("serializes signing requests and releases ownership after cancellation", async () => {
    let cancel!: (error: Error) => void;
    const coordinator = createSigningCoordinator();
    const first = coordinator.run(
      { operation: "conversion", account: signer.publicKey() },
      () => new Promise<never>((_, reject) => (cancel = reject)),
    );

    expect(coordinator.pending).toEqual({
      operation: "conversion",
      account: signer.publicKey(),
    });
    await expect(
      coordinator.run({ operation: "bridge", account: signer.publicKey() }, () =>
        Promise.resolve("not reached"),
      ),
    ).rejects.toThrow("conversion signing request is already waiting");

    cancel(new Error("Request declined"));
    await expect(first).rejects.toThrow("Request declined");
    expect(coordinator.pending).toBeNull();
    await expect(
      coordinator.run({ operation: "bridge", account: signer.publicKey() }, () =>
        Promise.resolve("available"),
      ),
    ).resolves.toBe("available");
  });

  it("force-settles an outstanding request via abandon() instead of leaving it to hang", async () => {
    const coordinator = createSigningCoordinator();
    const outstanding = coordinator.run(
      { operation: "transaction", account: signer.publicKey() },
      () => new Promise(() => undefined),
    );
    coordinator.abandon(new Error("Wallet disconnected before the signature completed."));
    await expect(outstanding).rejects.toThrow(
      "Wallet disconnected before the signature completed.",
    );
    expect(coordinator.pending).toBeNull();
    // Abandoning with nothing outstanding is a no-op, not an error.
    expect(() => {
      coordinator.abandon(new Error("unused"));
    }).not.toThrow();
  });

  it("rejects stale approval provenance before opening a wallet prompt", async () => {
    await expect(
      walletSign("freighter", envelope().original, signer.publicKey(), {
        account: Keypair.random().publicKey(),
        network: TESTNET.networkPassphrase,
        operation: "bridge",
      }),
    ).rejects.toThrow("account changed");
    expect(api.freighter.signTransaction).not.toHaveBeenCalled();
  });
  it("restores Freighter with silent lookup and requests access only for explicit connection", async () => {
    expect(await walletAddress("freighter", false)).toBe(signer.publicKey());
    expect(api.freighter.requestAccess).not.toHaveBeenCalled();
    expect(await walletAddress("freighter")).toBe(signer.publicKey());
    expect(api.freighter.requestAccess).toHaveBeenCalledOnce();
  });
  it("preserves an explicit wallet rejection", async () => {
    api.freighter.requestAccess.mockResolvedValue({
      address: "",
      error: { message: "Request declined" },
    });
    await expect(walletAddress("freighter")).rejects.toThrow("Request declined");
  });
  it.each([
    ["albedo", () => api.albedo.tx.mockRejectedValue(new Error("popup closed"))],
    ["xbull", () => api.xbull.sign.mockRejectedValue(new Error("popup closed"))],
  ] as const)("does not retain a %s approval after the popup closes", async (id, reject) => {
    reject();
    const first = envelope();
    await expect(walletSign(id, first.original, signer.publicKey())).rejects.toThrow(
      "popup closed",
    );

    const retry = envelope();
    if (id === "albedo") api.albedo.tx.mockResolvedValue({ signed_envelope_xdr: retry.signed });
    else api.xbull.sign.mockResolvedValue(retry.signed);
    await expect(walletSign(id, retry.original, signer.publicKey())).resolves.toEqual({
      signedTxXdr: retry.signed,
    });
  });
  it("rejects a Freighter network switch before requesting a signature", async () => {
    api.freighter.getNetworkDetails.mockResolvedValue({
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    });
    await expect(walletSign("freighter", envelope().original, signer.publicKey())).rejects.toThrow(
      "Testnet",
    );
    expect(api.freighter.signTransaction).not.toHaveBeenCalled();
  });
  it("rejects a Freighter account switch before requesting a signature", async () => {
    api.freighter.getAddress.mockResolvedValue({ address: Keypair.random().publicKey() });
    await expect(walletSign("freighter", envelope().original, signer.publicKey())).rejects.toThrow(
      "account changed",
    );
    expect(api.freighter.signTransaction).not.toHaveBeenCalled();
  });
  it("passes the account and Testnet network to Freighter and verifies its signed envelope", async () => {
    const { original, signed } = envelope();
    api.freighter.signTransaction.mockResolvedValue({ signedTxXdr: signed });
    expect(await walletSign("freighter", original, signer.publicKey())).toEqual({
      signedTxXdr: signed,
    });
    expect(api.freighter.signTransaction).toHaveBeenCalledWith(original, {
      address: signer.publicKey(),
      networkPassphrase: TESTNET.networkPassphrase,
    });
  });
  it("asks Albedo to sign on Testnet without submitting", async () => {
    const { original, signed } = envelope();
    api.albedo.tx.mockResolvedValue({ signed_envelope_xdr: signed });
    expect(await walletSign("albedo", original, signer.publicKey())).toEqual({
      signedTxXdr: signed,
    });
    expect(api.albedo.tx).toHaveBeenCalledWith({
      xdr: original,
      pubkey: signer.publicKey(),
      network: "testnet",
      submit: false,
    });
  });
  it("passes xBull the exact account/network and closes its connections", async () => {
    const { original, signed } = envelope();
    api.xbull.sign.mockResolvedValue(signed);
    expect(await walletSign("xbull", original, signer.publicKey())).toEqual({
      signedTxXdr: signed,
    });
    expect(api.xbull.sign).toHaveBeenCalledWith({
      xdr: original,
      publicKey: signer.publicKey(),
      network: TESTNET.networkPassphrase,
    });
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
  });
  it("closes xBull connections after cancellation", async () => {
    api.xbull.connect.mockRejectedValue(new Error("Request declined"));
    await expect(walletAddress("xbull")).rejects.toThrow("declined");
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
  });
  it("rejects a LOBSTR account switch before requesting a signature", async () => {
    api.lobstr.getPublicKey.mockResolvedValue(Keypair.random().publicKey());
    await expect(walletSign("lobstr", envelope().original, signer.publicKey())).rejects.toThrow(
      "account changed",
    );
    expect(api.lobstr.signTransaction).not.toHaveBeenCalled();
  });
  it("cryptographically checks LOBSTR's signature even though its API has no network option", async () => {
    const { original, signed } = envelope();
    api.lobstr.signTransaction.mockResolvedValue(signed);
    expect(await walletSign("lobstr", original, signer.publicKey())).toEqual({
      signedTxXdr: signed,
    });
    api.lobstr.signTransaction.mockResolvedValue(original);
    await expect(walletSign("lobstr", original, signer.publicKey())).rejects.toThrow(
      "did not sign",
    );
  });

  describe("Read-only account inspection and mode reconciliation (issue 48)", () => {
    it("validates Stellar public addresses for read-only inspection", async () => {
      const valid = Keypair.random().publicKey();
      await expect(validateStellarAddress(valid)).resolves.toBe(valid);
      await expect(validateStellarAddress(`  ${valid}  `)).resolves.toBe(valid);
      await expect(validateStellarAddress("invalid-public-key")).rejects.toThrow(
        "Enter a valid Stellar public address",
      );
      await expect(
        validateStellarAddress("0x71C8fb861337518779b10D2C283F00424534ffEB"),
      ).rejects.toThrow("Enter a valid Stellar public address");
      await expect(validateStellarAddress("")).rejects.toThrow(
        "Enter a valid Stellar public address",
      );
    });

    it("a typed public address must never grant signing", async () => {
      const { original } = envelope();
      const typedAddress = Keypair.random().publicKey();

      // walletSign with isReadOnly flag throws and does not invoke wallet adapter
      await expect(
        walletSign("freighter", original, typedAddress, undefined, { isReadOnly: true }),
      ).rejects.toThrow(WalletSigningError);
      try {
        await walletSign("freighter", original, typedAddress, undefined, { isReadOnly: true });
      } catch (err) {
        expect(err).toBeInstanceOf(WalletSigningError);
        expect((err as WalletSigningError).code).toBe("READ_ONLY_MODE");
      }
      expect(api.freighter.signTransaction).not.toHaveBeenCalled();

      // walletSign with a non-wallet identifier throws
      await expect(walletSign("read-only" as never, original, typedAddress)).rejects.toThrow(
        "typed public address cannot sign",
      );
      expect(api.freighter.signTransaction).not.toHaveBeenCalled();

      // assertSigningAuthorized rejects read-only mode or missing walletId
      expect(() => {
        assertSigningAuthorized({
          account: typedAddress,
          walletId: null,
          isReadOnly: true,
        });
      }).toThrow("typed public address cannot sign");

      expect(() => {
        assertSigningAuthorized({
          account: typedAddress,
          walletId: "freighter",
          isReadOnly: true,
        });
      }).toThrow("typed public address cannot sign");

      expect(() => {
        assertSigningAuthorized({
          account: typedAddress,
          walletId: null,
          isReadOnly: false,
        });
      }).toThrow("typed public address cannot sign");
    });

    it("requires explicit mode reconciliation when the connected account differs from the viewed address", async () => {
      const { original } = envelope();
      const connectedAccount = signer.publicKey();
      const viewedAddress = Keypair.random().publicKey();

      // Mismatch between connected wallet and viewed address requires reconciliation
      expect(() => {
        assertSigningAuthorized({
          account: viewedAddress,
          walletId: "freighter",
          isReadOnly: false,
          connectedAccount,
          viewedAddress,
        });
      }).toThrow(WalletSigningError);

      try {
        assertSigningAuthorized({
          account: viewedAddress,
          walletId: "freighter",
          isReadOnly: false,
          connectedAccount,
          viewedAddress,
        });
      } catch (err) {
        expect(err).toBeInstanceOf(WalletSigningError);
        expect((err as WalletSigningError).code).toBe("ACCOUNT_MISMATCH");
      }

      // walletSign rejects mismatched connected account
      await expect(
        walletSign("freighter", original, viewedAddress, undefined, {
          isReadOnly: false,
          connectedAccount,
        }),
      ).rejects.toThrow(
        "Connected wallet differs from viewed address. Reconcile mode before signing.",
      );
      expect(api.freighter.signTransaction).not.toHaveBeenCalled();

      // Reconciling viewedAddress to match connectedAccount allows signing
      expect(() => {
        assertSigningAuthorized({
          account: connectedAccount,
          walletId: "freighter",
          isReadOnly: false,
          connectedAccount,
          viewedAddress: connectedAccount,
        });
      }).not.toThrow();
    });

    it("keeps read-only history errors separate from wallet errors", async () => {
      // Validation error for read-only inspection produces specific read-only message
      let readOnlyError: string | null = null;
      let walletError: string | null = null;

      try {
        await validateStellarAddress("bad-address");
      } catch (err) {
        readOnlyError = err instanceof Error ? err.message : String(err);
      }

      expect(readOnlyError).toBe("Enter a valid Stellar public address (G...).");
      expect(walletError).toBeNull();

      // A wallet failure sets walletError while keeping read-only error distinct
      api.freighter.requestAccess.mockResolvedValueOnce({
        address: "",
        error: { message: "Freighter rejected connection" },
      });

      try {
        await walletAddress("freighter");
      } catch (err) {
        walletError = err instanceof Error ? err.message : String(err);
      }

      expect(walletError).toBe("Freighter rejected connection");
      expect(readOnlyError).toBe("Enter a valid Stellar public address (G...).");
    });
  });

  it("rejects an empty or missing signature instead of assuming success", () => {
    const { original } = envelope();
    expect(() => verifyWalletSignature(original, "", signer.publicKey())).toThrow(
      "did not return a signed transaction",
    );
  });
});

describe("An outstanding approval resolves to an explicit failure instead of hanging forever", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives up on a Freighter signature that never responds (extension removed or popup closed)", async () => {
    vi.useFakeTimers();
    api.freighter.signTransaction.mockReturnValue(new Promise(() => undefined));
    const pending = walletSign("freighter", envelope().original, signer.publicKey());
    const assertion = expect(pending).rejects.toThrow(
      "The approval outcome is unknown. Close the wallet prompt and review before trying again. Nothing is automatically submitted.",
    );
    await vi.advanceTimersByTimeAsync(WALLET_SIGN_TIMEOUT_MS);
    await assertion;
    expect(api.freighter.getNetworkDetails).toHaveBeenCalled();
  });

  it("never treats a signature that arrives after giving up as a success", async () => {
    vi.useFakeTimers();
    const late: { resolve: ((value: { signedTxXdr: string }) => void) | null } = {
      resolve: null,
    };
    api.freighter.signTransaction.mockReturnValue(
      new Promise<{ signedTxXdr: string }>((resolve) => {
        late.resolve = resolve;
      }),
    );
    const pending = walletSign("freighter", envelope().original, signer.publicKey());
    const assertion = expect(pending).rejects.toThrow("did not respond to the signature request");
    await vi.advanceTimersByTimeAsync(WALLET_SIGN_TIMEOUT_MS);
    await assertion;
    // The wallet eventually answers long after Hyperion gave up on it. The stale answer must be
    // discarded, never resubmitted or accepted as a late success.
    late.resolve?.({ signedTxXdr: envelope().signed });
    await vi.advanceTimersByTimeAsync(0);
  });

  it("still closes xBull's bridge connections when its popup closes without responding", async () => {
    vi.useFakeTimers();
    api.xbull.sign.mockReturnValue(new Promise(() => undefined));
    const pending = walletSign("xbull", envelope().original, signer.publicKey());
    const assertion = expect(pending).rejects.toThrow(
      "xBull closed or did not respond to the signature request",
    );
    await vi.advanceTimersByTimeAsync(WALLET_SIGN_TIMEOUT_MS);
    await assertion;
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
  });

  it("turns a lost extension connection into an actionable message instead of a raw runtime error", async () => {
    api.freighter.signTransaction.mockRejectedValue(new Error("Extension context invalidated."));
    await expect(walletSign("freighter", envelope().original, signer.publicKey())).rejects.toThrow(
      "The wallet extension was removed or reloaded. Reopen it and try again.",
    );
  });
});

describe("Connection generation tracking", () => {
  it("releases a superseded account request before its old adapter responds", async () => {
    let finishOld!: (value: { address: string }) => void;
    api.freighter.requestAccess.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    const tracker = createGenerationTracker();
    const oldRequest = tracker.run(() => walletAddress("freighter"));
    await vi.waitFor(() => {
      expect(api.freighter.requestAccess).toHaveBeenCalled();
    });
    tracker.advance();
    await expect(oldRequest).rejects.toThrow("wallet connection changed");
    await expect(tracker.run(() => walletAddress("freighter"))).resolves.toBe(signer.publicKey());
    finishOld({ address: Keypair.random().publicKey() });
    await Promise.resolve();
    await expect(oldRequest).rejects.toThrow("wallet connection changed");
  });

  it("never starts an old generation's deferred action after reconnection", async () => {
    const tracker = createGenerationTracker();
    const action = vi.fn(() => Promise.resolve("stale"));
    const oldRequest = tracker.run(action);
    tracker.advance();
    await expect(oldRequest).rejects.toThrow("wallet connection changed");
    expect(action).not.toHaveBeenCalled();
    await expect(tracker.run(() => Promise.resolve("current"))).resolves.toBe("current");
  });

  it("starts at zero and advances monotonically", () => {
    const tracker = createGenerationTracker();
    expect(tracker.value()).toBe(0);
    expect(tracker.advance()).toBe(1);
    expect(tracker.advance()).toBe(2);
    expect(tracker.value()).toBe(2);
  });

  it("lets a caller detect that its captured generation is no longer current", () => {
    const tracker = createGenerationTracker();
    const issued = tracker.value();
    expect(tracker.value()).toBe(issued);
    tracker.advance();
    expect(tracker.value()).not.toBe(issued);
  });

  it("discards a late wallet address result once the connection has moved on", async () => {
    let settleFirstRequest!: (address: string) => void;
    api.freighter.requestAccess.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settleFirstRequest = (address) => {
            resolve({ address });
          };
        }),
    );
    const tracker = createGenerationTracker();
    const issuedGeneration = tracker.value();
    const firstRequest = walletAddress("freighter").then((value) => ({
      value,
      // Mirrors the check a caller (e.g. the wallet context's signTransaction) makes once
      // its awaited call resolves: has the connection generation moved on since this call
      // was issued?
      stale: tracker.value() !== issuedGeneration,
    }));

    // Let walletAddress's own `isConnected()` await run before Freighter's request mock is
    // actually invoked, so `settleFirstRequest` is assigned before we use it below.
    await vi.waitFor(() => {
      if (typeof settleFirstRequest !== "function") throw new Error("not yet called");
    });

    // The user disconnects/reconnects before Freighter's first request settles.
    tracker.advance();
    settleFirstRequest(signer.publicKey());

    const { value, stale } = await firstRequest;
    expect(value).toBe(signer.publicKey());
    expect(stale).toBe(true);
  });

  it("does not flag a result as stale when the generation has not moved on", async () => {
    const tracker = createGenerationTracker();
    const issuedGeneration = tracker.value();
    const result = await walletAddress("freighter", false).then((value) => ({
      value,
      stale: tracker.value() !== issuedGeneration,
    }));
    expect(result.stale).toBe(false);
  });
});

describe("Bounded wallet adapter request timeouts", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("clears its timer when cancelled and observes a late rejecting adapter", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let failLate!: (reason: Error) => void;
    const pending = withTimeout(
      new Promise<never>((_resolve, reject) => {
        failLate = reject;
      }),
      20_000,
      "timed out",
      WalletTimeoutError,
      controller.signal,
    );
    controller.abort(new Error("Connection superseded"));
    await expect(pending).rejects.toThrow("Connection superseded");
    expect(vi.getTimerCount()).toBe(0);
    failLate(new Error("Late extension failure"));
    await vi.advanceTimersByTimeAsync(0);
  });

  it.each([true, false])(
    "normalizes string abort reasons before or during a request (%s)",
    async (alreadyAborted) => {
      vi.useFakeTimers();
      const controller = new AbortController();
      if (alreadyAborted) controller.abort("Connection superseded");
      const pending = withTimeout(
        stalled(),
        20_000,
        "timed out",
        WalletTimeoutError,
        controller.signal,
      );
      if (!alreadyAborted) controller.abort("Connection superseded");
      await expect(pending).rejects.toBeInstanceOf(Error);
      await expect(pending).rejects.toThrow("Connection superseded");
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("cancels a stalled xBull account request and closes the old bridge", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    api.xbull.connect.mockReturnValue(stalled());
    const pending = walletAddress("xbull", true, controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(new Error("Disconnected"));
    await expect(pending).rejects.toThrow("Disconnected");
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("frees a stalled availability check instead of hanging and never requests access", async () => {
    vi.useFakeTimers();
    api.freighter.isConnected.mockReturnValue(stalled());
    const pending = walletAddress("freighter");
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletTimeoutError);
    await vi.advanceTimersByTimeAsync(8_000);
    await assertion;
    expect(api.freighter.requestAccess).not.toHaveBeenCalled();
  });

  it("frees a stalled account fetch instead of hanging", async () => {
    vi.useFakeTimers();
    api.freighter.requestAccess.mockReturnValue(stalled());
    const pending = walletAddress("freighter");
    const assertion = expect(pending).rejects.toThrow(/did not return an account/);
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
  });

  it("frees a stalled LOBSTR availability check instead of hanging", async () => {
    vi.useFakeTimers();
    api.lobstr.isConnected.mockReturnValue(stalled());
    const pending = walletAddress("lobstr");
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletTimeoutError);
    await vi.advanceTimersByTimeAsync(8_000);
    await assertion;
    expect(api.lobstr.getPublicKey).not.toHaveBeenCalled();
  });

  it("frees a stalled xBull connect and still closes the bridge connection", async () => {
    vi.useFakeTimers();
    api.xbull.connect.mockReturnValue(stalled());
    const pending = walletAddress("xbull");
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletTimeoutError);
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
  });

  it("treats a Freighter signing timeout as uncertain rather than failed, without resubmitting", async () => {
    const { original } = envelope();
    vi.useFakeTimers();
    api.freighter.signTransaction.mockReturnValue(stalled());
    const pending = walletSign("freighter", original, signer.publicKey());
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletSigningUncertainError);
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    expect(api.freighter.signTransaction).toHaveBeenCalledOnce();
  });

  it("treats an xBull signing timeout as uncertain and still closes the bridge connection", async () => {
    const { original } = envelope();
    vi.useFakeTimers();
    api.xbull.sign.mockReturnValue(stalled());
    const pending = walletSign("xbull", original, signer.publicKey());
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletSigningUncertainError);
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    expect(api.xbull.closeConnections).toHaveBeenCalledOnce();
  });

  it("never lets a late adapter response resolve a signing call that already timed out", async () => {
    const { original, signed } = envelope();
    let resolveLate: ((value: { signedTxXdr: string }) => void) | undefined;
    api.freighter.signTransaction.mockReturnValue(
      new Promise((resolve) => {
        resolveLate = resolve;
      }),
    );
    vi.useFakeTimers();
    const pending = walletSign("freighter", original, signer.publicKey());
    const assertion = expect(pending).rejects.toBeInstanceOf(WalletSigningUncertainError);
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    // The real wallet response arrives only after Hyperion already treated the request as
    // uncertain and moved on. It must be dropped, not retroactively resubmitted or trusted.
    resolveLate?.({ signedTxXdr: signed });
    await vi.advanceTimersByTimeAsync(0);
  });
});

describe("Wallet network detection", () => {
  it("reports the testnet passphrase from Freighter when it is on Testnet", async () => {
    expect(await walletNetwork("freighter")).toBe(TESTNET.networkPassphrase);
    expect(api.freighter.getNetworkDetails).toHaveBeenCalledOnce();
  });

  it("reports a non-testnet passphrase from Freighter when switched to mainnet", async () => {
    const mainnet = "Public Global Stellar Network ; September 2015";
    api.freighter.getNetworkDetails.mockResolvedValue({ networkPassphrase: mainnet });
    expect(await walletNetwork("freighter")).toBe(mainnet);
  });

  it("returns null for Freighter when getNetworkDetails reports an error", async () => {
    api.freighter.getNetworkDetails.mockResolvedValue({
      networkPassphrase: "",
      error: { message: "Not connected" },
    });
    expect(await walletNetwork("freighter")).toBeNull();
  });

  it("returns null for Freighter when it throws", async () => {
    api.freighter.getNetworkDetails.mockRejectedValue(new Error("Extension removed"));
    expect(await walletNetwork("freighter")).toBeNull();
  });

  it("returns the testnet passphrase for LOBSTR when it reports stellar network", async () => {
    api.lobstr.getConnectedWallet.mockResolvedValue({
      publicKey: signer.publicKey(),
      network: "stellar",
    });
    expect(await walletNetwork("lobstr")).toBe(TESTNET.networkPassphrase);
    expect(api.lobstr.getConnectedWallet).toHaveBeenCalledOnce();
  });

  it("returns null for LOBSTR when getConnectedWallet returns null (not connected)", async () => {
    api.lobstr.getConnectedWallet.mockResolvedValue(null);
    expect(await walletNetwork("lobstr")).toBeNull();
  });

  it("returns a non-testnet marker for LOBSTR when it reports ripple network", async () => {
    api.lobstr.getConnectedWallet.mockResolvedValue({
      publicKey: signer.publicKey(),
      network: "ripple",
    });
    const result = await walletNetwork("lobstr");
    expect(result).not.toBeNull();
    expect(result).not.toBe(TESTNET.networkPassphrase);
  });

  it("returns null for LOBSTR when it throws", async () => {
    api.lobstr.getConnectedWallet.mockRejectedValue(new Error("Extension removed"));
    expect(await walletNetwork("lobstr")).toBeNull();
  });

  it("returns null for Albedo (no network query API)", async () => {
    expect(await walletNetwork("albedo")).toBeNull();
    expect(api.albedo.publicKey).not.toHaveBeenCalled();
  });

  it("returns null for xBull (no network query API)", async () => {
    expect(await walletNetwork("xbull")).toBeNull();
    expect(api.xbull.connect).not.toHaveBeenCalled();
  });

  it("walletSign blocks Freighter signing when getNetworkDetails reports mainnet", async () => {
    const mainnet = "Public Global Stellar Network ; September 2015";
    api.freighter.getNetworkDetails.mockResolvedValue({ networkPassphrase: mainnet });
    await expect(walletSign("freighter", envelope().original, signer.publicKey())).rejects.toThrow(
      "Testnet",
    );
    expect(api.freighter.signTransaction).not.toHaveBeenCalled();
  });

  it("walletSign is not blocked for Albedo when network query returns null", async () => {
    const { original, signed } = envelope();
    api.albedo.publicKey.mockResolvedValue({ pubkey: signer.publicKey() });
    api.albedo.tx.mockResolvedValue({ signed_envelope_xdr: signed });
    // Albedo returns null from walletNetwork, so signing must proceed and reach the wallet.
    await expect(walletSign("albedo", original, signer.publicKey())).resolves.toEqual({
      signedTxXdr: signed,
    });
    expect(api.albedo.tx).toHaveBeenCalledOnce();
  });

  it("respects an AbortSignal and returns null instead of throwing on cancellation", async () => {
    const controller = new AbortController();
    controller.abort(new Error("Cancelled"));
    // walletNetwork catches all errors and returns null; a cancelled signal should not propagate.
    expect(await walletNetwork("freighter", controller.signal)).toBeNull();
  });

  it("assertWalletNetwork allows matching network passphrase and null", () => {
    expect(() => {
      assertWalletNetwork(TESTNET.networkPassphrase);
    }).not.toThrow();
    expect(() => {
      assertWalletNetwork(null);
    }).not.toThrow();
  });

  it("assertWalletNetwork throws actionable message when wrong network is selected", () => {
    expect(() => {
      assertWalletNetwork(
        "Public Global Stellar Network ; September 2015",
        TESTNET.networkPassphrase,
        "Freighter",
      );
    }).toThrow("Switch Freighter to Stellar Testnet before signing.");
  });

  it("walletSign blocks LOBSTR signing when connected to wrong network", async () => {
    api.lobstr.getConnectedWallet.mockResolvedValue({
      publicKey: signer.publicKey(),
      network: "ripple",
    });
    await expect(walletSign("lobstr", envelope().original, signer.publicKey())).rejects.toThrow(
      "Switch LOBSTR to Stellar Testnet before signing.",
    );
    expect(api.lobstr.signTransaction).not.toHaveBeenCalled();
  });
});

describe("wallet initialization race regression", () => {
  it("keeps the newer adapter connection when the older adapter resolves last", async () => {
    let finishOlder!: (address: string) => void;
    let finishNewer!: (address: string) => void;
    const olderAdapter = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishOlder = resolve;
        }),
    );
    const newerAdapter = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishNewer = resolve;
        }),
    );
    const tracker = createGenerationTracker();
    let activeWallet: { adapter: string; address: string } | null = null;

    const initialize = async (adapter: string, request: () => Promise<string>) => {
      const issuedGeneration = tracker.value();
      try {
        const address = await tracker.run(() => request());
        if (tracker.value() === issuedGeneration) activeWallet = { adapter, address };
      } catch {
        // A superseded adapter initialization is intentionally discarded.
      }
    };

    const older = initialize("older-adapter", olderAdapter);
    await vi.waitFor(() => expect(olderAdapter).toHaveBeenCalledOnce());

    tracker.advance();
    const newer = initialize("newer-adapter", newerAdapter);
    await vi.waitFor(() => expect(newerAdapter).toHaveBeenCalledOnce());

    const newerAddress = Keypair.random().publicKey();
    finishNewer(newerAddress);
    await newer;
    expect(activeWallet).toEqual({ adapter: "newer-adapter", address: newerAddress });

    // The old adapter responds after the new connection is already active.
    finishOlder(Keypair.random().publicKey());
    await older;
    expect(activeWallet).toEqual({ adapter: "newer-adapter", address: newerAddress });
  });
});
