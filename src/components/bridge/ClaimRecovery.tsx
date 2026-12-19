"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatUnits } from "@hyperion/protocol";
import { fetchClaims } from "../../api";
import { TESTNET } from "../../config/testnet";
import {
  batchClaimSettlementSupport,
  errorMessage,
  getClaims,
  resolveClaimSettlementCheckpoint,
  submitSettleClaim,
  submitSettleClaims,
  type CheckpointRecoveryResult,
  type PendingClaim,
  type SubmissionReconciliation,
  type TransactionPhase,
  type TransactionResult,
} from "../../contracts";
import {
  acquireClaimSettlementLease,
  assertCheckpointStorage,
  claimSettlementIdentities,
  getClaimSettlementCheckpoint,
  saveClaimSettlementCheckpoint,
  useClaimSettlementCheckpoint,
  useTransferCheckpoint,
  type ClaimSettlementCheckpoint,
} from "../../contracts/checkpoint";
import {
  claimSupportContext,
  claimSupportHref,
  claimSupportSummary,
} from "../../lib/claim-support";
import { groupClaimsByToken } from "../../lib/claim-review";
import { settlementPhaseMessage } from "../../lib/messages";
import { useMessages, useTranslations } from "../../lib/runtime-capabilities-context";
import { useStellarWallet } from "../../wallets";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import { ApprovalDetails, type ExactApprovalAmount } from "./ApprovalDetails";
import { CopyableAddress } from "./AssetPicker";
import styles from "./Bridge.module.css";

function claimApprovalAmounts(claims: readonly PendingClaim[]): ExactApprovalAmount[] {
  const amounts: ExactApprovalAmount[] = [];
  for (const claim of claims) {
    const isUsdc = claim.token === TESTNET.token;
    const decimals = isUsdc ? 7 : null;
    const unit = isUsdc ? "USDC" : claim.token;
    amounts.push({
      label: `Claim ${claim.id.toString()} recorded entitlement`,
      raw: claim.amount,
      decimals,
      unit,
      kind: "estimate",
    });
    if (claim.custody.status === "verified" && claim.custody.routerBalance !== null) {
      amounts.push({
        label: `Claim ${claim.id.toString()} router token custody`,
        raw: claim.custody.routerBalance,
        decimals,
        unit,
        kind: "exact",
      });
    }
  }
  return amounts;
}

function ClaimReviewSummary({ claims }: { readonly claims: readonly PendingClaim[] }) {
  const groups = groupClaimsByToken(claims);
  return (
    <section aria-labelledby="claim-review-summary-heading">
      <h2 id="claim-review-summary-heading">Claim review summary</h2>
      <p className={styles.reviewNote}>
        Grouped by token contract address. Recorded entitlements stay listed per claim, and no
        aggregate liability or withdrawable total is inferred.
      </p>
      {groups.length === 0 ? (
        <p role="status">No claim records to summarize.</p>
      ) : (
        <ul aria-label="Claim review grouped by token">
          {groups.map((group) => (
            <li key={group.token || "unavailable"}>
              <p className={styles.address}>
                Token{" "}
                {group.token ? (
                  <CopyableAddress value={group.token} label="claim token" />
                ) : (
                  "address unavailable"
                )}
              </p>
              <p>
                {group.claimIds.length} claim{group.claimIds.length === 1 ? "" : "s"}:{" "}
                {group.claimIds.join(", ")}
              </p>
              <p>
                {group.parkedCount} parked, {group.settledCount} settled on chain.
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ClaimRecovery() {
  const message = useMessages();
  const translations = useTranslations();
  const wallet = useStellarWallet();
  const currentAccount = useRef(wallet.address);
  useLayoutEffect(() => {
    currentAccount.current = wallet.address;
  }, [wallet.address]);
  const [id, setId] = useState("");
  const [claims, setClaims] = useState<PendingClaim[]>([]);
  const [reviewedAt, setReviewedAt] = useState<string | null>(null);
  const [batchSupported, setBatchSupported] = useState<boolean | null>(null);
  const [inspectionError, setInspectionError] = useState<{
    action: "lookup" | "parked";
    message: string;
  } | null>(null);
  const [checkpointError, setCheckpointError] = useState<string | null>(null);
  const [settlementError, setSettlementError] = useState<{
    claimId: string | null;
    message: string;
  } | null>(null);
  const [noParkedClaims, setNoParkedClaims] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TransactionResult | null>(null);
  const [claimPhase, setClaimPhase] = useState<TransactionPhase | null>(null);
  const { checkpoint, blocked: claimStorageError } = useClaimSettlementCheckpoint();
  const pendingTransfer = useTransferCheckpoint();
  const [recovery, setRecovery] = useState<CheckpointRecoveryResult | null>(null);
  const settlementController = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const statusAction = useRef<HTMLButtonElement>(null);
  const resultAction = useRef<HTMLAnchorElement>(null);
  const settlementFocusPending = useRef(false);
  useEffect(() => {
    if (busy || !settlementFocusPending.current) return;
    settlementFocusPending.current = false;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !active.matches(":disabled")
      )
        return;
      if (statusAction.current && !statusAction.current.disabled) statusAction.current.focus();
      else resultAction.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [busy, checkpoint, result]);
  useEffect(() => {
    mounted.current = true;
    const activeGeneration = generation;
    return () => {
      mounted.current = false;
      activeGeneration.current++;
      settlementController.current?.abort();
    };
  }, []);
  const saveSignedClaims = (account: string, reviewed: readonly PendingClaim[], hash: string) => {
    const first = reviewed[0];
    if (!first) throw new Error("No reviewed claim identity is available.");
    saveClaimSettlementCheckpoint({
      router: TESTNET.router,
      account,
      chain: "stellar-testnet",
      deploymentHash: first.deployment.wasmHash,
      claimId: reviewed.map((claim) => claim.id).join(","),
      recipient: first.recipient,
      token: first.token,
      amount: reviewed.reduce((sum, claim) => sum + claim.amount, 0n).toString(),
      claims: reviewed.map((claim) => ({
        claimId: claim.id.toString(),
        recipient: claim.recipient,
        token: claim.token,
        amount: claim.amount.toString(),
      })),
      txHash: hash,
    });
  };
  const checkSettlement = async (saved: ClaimSettlementCheckpoint, signal?: AbortSignal) => {
    const active = () => !signal?.aborted && mounted.current;
    const outcome = await resolveClaimSettlementCheckpoint(saved, signal);
    if (!active()) return outcome;
    setRecovery(outcome);
    if (outcome.status !== "unknown") {
      const refreshed = await getClaims(
        claimSettlementIdentities(saved).map((claim) => BigInt(claim.claimId)),
      );
      if (!active()) return outcome;
      const identities = claimSettlementIdentities(saved);
      if (
        refreshed.some((claim, index) => {
          const identity = identities[index];
          if (!identity) return true;
          return (
            claim.id.toString() !== identity.claimId ||
            claim.recipient !== identity.recipient ||
            claim.token !== identity.token ||
            claim.amount.toString() !== identity.amount ||
            (outcome.status === "confirmed" && !claim.settled)
          );
        })
      )
        throw new Error(
          "Claim evidence changed during reconciliation. The saved hash remains unresolved.",
        );
      saveClaimSettlementCheckpoint(null, saved);
      setClaims(refreshed);
      setReviewedAt(new Date().toISOString());
      setResult({ txHash: saved.txHash, status: outcome.status });
    }
    return outcome;
  };
  const reconcileSettlement = async () => {
    if (!checkpoint || busy || claimStorageError) return;
    const saved = checkpoint;
    const controller = new AbortController();
    settlementController.current?.abort();
    settlementController.current = controller;
    setBusy(true);
    setCheckpointError(null);
    try {
      await checkSettlement(saved, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted && mounted.current) setCheckpointError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted && mounted.current) setBusy(false);
    }
  };
  const claimApproval: WalletApprovalProvenance | null =
    wallet.isConnected && wallet.address
      ? {
          account: wallet.address,
          network: TESTNET.networkPassphrase,
          operation: "claim-settlement",
          ...(reviewedAt ? { reviewedAt } : {}),
        }
      : null;
  const lookup = async () => {
    setBusy(true);
    setInspectionError(null);
    setSettlementError(null);
    setNoParkedClaims(false);
    try {
      const ids = id
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((value) => BigInt(value));
      const reviewed = await getClaims(ids);
      setClaims(reviewed);
      setReviewedAt(new Date().toISOString());
      setResult(null);
      setBatchSupported(ids.length > 1 ? await batchClaimSettlementSupport() : null);
    } catch (cause) {
      setInspectionError({ action: "lookup", message: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };
  const loadOpenClaims = async () => {
    setBusy(true);
    setInspectionError(null);
    setSettlementError(null);
    setNoParkedClaims(false);
    try {
      const response = await fetchClaims({
        chain: "stellar-testnet",
        settled: "false",
        limit: "20",
      });
      const ids = response.claims.map((claim) => BigInt(claim.claimId));
      setId(ids.join(", "));
      if (ids.length === 0) {
        setNoParkedClaims(true);
        return;
      }
      const reviewed = await getClaims(ids);
      setClaims(reviewed);
      setReviewedAt(new Date().toISOString());
      setResult(null);
      setBatchSupported(ids.length > 1 ? await batchClaimSettlementSupport() : null);
    } catch (cause) {
      setInspectionError({ action: "parked", message: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };
  const settleReviewed = async (reviewed: readonly PendingClaim[], claimId: string | null) => {
    if (
      !wallet.isReady ||
      !wallet.address ||
      busy ||
      checkpoint ||
      claimStorageError ||
      !reviewed.length
    )
      return;
    const account = wallet.address;
    const controller = new AbortController();
    settlementController.current?.abort();
    settlementController.current = controller;
    const scope = ++generation.current;
    const active = () =>
      mounted.current && scope === generation.current && !controller.signal.aborted;
    settlementFocusPending.current = true;
    let lease: Awaited<ReturnType<typeof acquireClaimSettlementLease>> | undefined;
    setBusy(true);
    setSettlementError(null);
    setRecovery(null);
    setClaimPhase("preparing");
    try {
      lease = await acquireClaimSettlementLease(account);
      assertCheckpointStorage();
      if (controller.signal.aborted || !mounted.current) return;
      const refreshed = await getClaims(reviewed.map((claim) => claim.id));
      setClaims(refreshed);
      if (
        refreshed.some((claim, index) => {
          const previous = reviewed[index];
          return (
            !previous ||
            claim.settled ||
            claim.recipient !== previous.recipient ||
            claim.token !== previous.token ||
            claim.amount !== previous.amount ||
            claim.deployment.wasmHash !== previous.deployment.wasmHash
          );
        })
      )
        throw new Error("The claims changed. Review the refreshed claims before signing.");
      const reconciliation: SubmissionReconciliation = {
        expectedAccount: account,
        getCurrentAccount: () => currentAccount.current,
        isSuperseded: () =>
          !mounted.current || scope !== generation.current || controller.signal.aborted,
        onSigned: (hash) => {
          saveSignedClaims(account, refreshed, hash);
        },
        onAccountSwitch: (hash) => {
          saveSignedClaims(account, refreshed, hash);
        },
      };
      const progress = (phase: TransactionPhase) => {
        if (mounted.current && scope === generation.current) setClaimPhase(phase);
      };
      const sign = (xdr: string, opts: Parameters<typeof wallet.signTransaction>[1]) =>
        wallet.signTransaction(xdr, { ...opts, operation: "claim" });
      const first = refreshed[0];
      if (!first) throw new Error("No current claim identity is available.");
      const transaction =
        refreshed.length === 1
          ? await submitSettleClaim(
              account,
              first.id,
              sign,
              claimApproval ?? undefined,
              reconciliation,
              controller.signal,
              first,
              progress,
            )
          : await submitSettleClaims(
              account,
              refreshed,
              sign,
              claimApproval ?? undefined,
              reconciliation,
              controller.signal,
              progress,
            );
      if (!active()) return;
      setResult(
        transaction.status === "confirmed" ? { ...transaction, status: "pending" } : transaction,
      );
      const saved = getClaimSettlementCheckpoint();
      if (transaction.status === "confirmed" && saved)
        await checkSettlement(saved, controller.signal);
    } catch (cause) {
      if (mounted.current && scope === generation.current)
        setSettlementError({ claimId, message: errorMessage(cause) });
    } finally {
      lease?.release();
      if (mounted.current && scope === generation.current) {
        setBusy(false);
        setClaimPhase(null);
      }
    }
  };
  const settleOne = (claim: PendingClaim) => settleReviewed([claim], claim.id.toString());
  const settle = () => settleReviewed(claims, null);
  const supportContext = claimSupportContext([
    ...claims.map((claim) => claim.id),
    ...(checkpoint ? claimSettlementIdentities(checkpoint).map((claim) => claim.claimId) : []),
  ]);
  return (
    <section
      id="claim-recovery"
      className={`${styles.panel} ${styles.recovery}`}
      aria-labelledby="claims-heading"
    >
      <header className={styles.recoveryHeading}>
        <h1 id="claims-heading">Recover a Stellar claim</h1>
        <p>For funds parked on the Stellar router.</p>
        {pendingTransfer && (
          <Link href="/#pending-recovery" scroll={false}>
            Check saved transfer
          </Link>
        )}
      </header>
      <div className={styles.recoveryBody}>
        <p>
          Review parked claims from the indexer or enter claim numbers. Every recipient and amount
          below is re-read from the deployed Stellar router before signing.
        </p>
        <section aria-labelledby="claim-support-heading">
          <h2 id="claim-support-heading">Claim support</h2>
          <p className={styles.reviewNote}>
            Public context you may choose to share: {claimSupportSummary(supportContext)}.
          </p>
          <p>
            Support uses the public GitHub issue form. No file, address, recipient or wallet
            information is sent automatically. Add it only if you choose to.
          </p>
          <a href={claimSupportHref(supportContext)} target="_blank" rel="noopener noreferrer">
            Open claim support on GitHub
          </a>
        </section>
        {claimStorageError && (
          <p role="alert" className={styles.error}>
            {claimStorageError}
          </p>
        )}
        {checkpoint && (
          <div className={styles.claimCheckpoint}>
            <p role="status" className={styles.reviewNote}>
              Settlement is unresolved. Check its outcome before requesting another signature.
            </p>
            <p className={styles.address}>Signed source hash: {checkpoint.txHash}</p>
            {claimSettlementIdentities(checkpoint).map((claim) => (
              <p className={styles.address} key={claim.claimId}>
                Claim {claim.claimId}: {claim.amount} base units of {claim.token}, recipient{" "}
                {claim.recipient}
              </p>
            ))}
            <button
              ref={statusAction}
              type="button"
              disabled={busy || !!claimStorageError}
              onClick={() => void reconcileSettlement()}
            >
              {message(busy ? "settlementChecking" : "settlementCheck")}
            </button>
            {checkpointError && (
              <p role="alert" className={styles.error}>
                Settlement status check failed: {checkpointError}
              </p>
            )}
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${checkpoint.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Inspect the saved source transaction
            </a>
          </div>
        )}
        {recovery && (
          <p role="status" aria-live="polite" className={styles.reviewNote}>
            {recovery.message}
          </p>
        )}
        {claimPhase && (
          <p role="status" aria-live="polite" className={styles.reviewNote}>
            {settlementPhaseMessage(claimPhase, translations)}
          </p>
        )}
        <button type="button" disabled={busy} onClick={() => void loadOpenClaims()}>
          {busy ? "Checking..." : "Load parked claims"}
        </button>
        {inspectionError?.action === "parked" && (
          <>
            <p role="alert" className={styles.error}>
              Parked claim lookup failed: {inspectionError.message}
            </p>
            <p className={styles.reviewNote}>Any claims already on screen were not changed.</p>
          </>
        )}
        {noParkedClaims && <p role="status">No parked claims found in the indexer.</p>}
        <label htmlFor="claim-id">Claim number</label>
        <input
          id="claim-id"
          inputMode="numeric"
          placeholder="1, 2, 3"
          value={id}
          onChange={(event) => {
            setId(event.target.value);
            setNoParkedClaims(false);
            setClaims([]);
            setReviewedAt(null);
            setBatchSupported(null);
            setInspectionError(null);
            setSettlementError(null);
          }}
          disabled={busy}
        />
        <button
          type="button"
          disabled={!/^\d+(?:[\s,]+\d+)*$/.test(id.trim()) || busy}
          onClick={() => void lookup()}
        >
          {busy ? "Checking..." : "Review claims"}
        </button>
        {inspectionError?.action === "lookup" && (
          <>
            <p role="alert" className={styles.error}>
              Claim review failed: {inspectionError.message}
            </p>
            <p className={styles.reviewNote}>Any claims already on screen were not changed.</p>
          </>
        )}
        {reviewedAt !== null && (
          <>
            <p role="status" className={styles.reviewNote}>
              Reviewed {claims.length} claim{claims.length === 1 ? "" : "s"} from the current router
              state.
            </p>
            <ClaimReviewSummary claims={claims} />
          </>
        )}
        {claims.length > 0 && (
          <>
            <p className={styles.reviewNote}>
              Verified from the current on-chain claim. The settler pays the recorded recipient,
              never the wallet that performs recovery.
            </p>
            <ul>
              {claims.map((claim) => (
                <li key={claim.id.toString()}>
                  <p className={styles.address}>
                    Claim {claim.id.toString()} recipient:{" "}
                    <CopyableAddress value={claim.recipient} label="claim recipient" />
                  </p>
                  <p>
                    Amount:{" "}
                    {claim.token === TESTNET.token
                      ? `${formatUnits(claim.amount, 7)} USDC`
                      : `${claim.amount} base units of ${claim.token}`}
                  </p>
                  <p>Status: {claim.settled ? "settled on chain" : "parked"}</p>
                  <p>Recorded entitlement does not establish the currently withdrawable amount.</p>
                  <p>
                    Router token custody:{" "}
                    {claim.custody.status === "verified" && claim.custody.routerBalance !== null
                      ? `${claim.custody.routerBalance} base units`
                      : "unknown"}
                    .
                  </p>
                  <p>{claim.custody.reason}</p>
                  <p>
                    Source transfer:{" "}
                    {claim.sourceTxHash ?? "unknown (not supplied by the contract)"}
                  </p>
                  <p>
                    Source association:{" "}
                    {claim.sourceTransferId ?? "unknown (not supplied by the contract)"}
                  </p>
                  <p className={styles.address}>
                    Verified router:{" "}
                    <CopyableAddress value={claim.deployment.router} label="verified router" />{" "}
                    (revision {claim.deployment.commit}, deployed at ledger{" "}
                    {claim.deployment.deployedLedger})
                  </p>
                  <p className={styles.address}>
                    Router WASM:{" "}
                    <CopyableAddress value={claim.deployment.wasmHash} label="router WASM hash" />
                  </p>
                  {(claims.length === 1 || batchSupported === false) &&
                    !claim.settled &&
                    claim.eligibility.status !== "unknown" &&
                    claimApproval && (
                      <>
                        <ApprovalDetails
                          approval={claimApproval}
                          amounts={claimApprovalAmounts([claim])}
                        />
                        <button
                          type="button"
                          disabled={
                            !wallet.isReady ||
                            busy ||
                            result?.status === "pending" ||
                            checkpoint !== null ||
                            !!claimStorageError
                          }
                          onClick={() => void settleOne(claim)}
                        >
                          Sign claim settlement
                        </button>
                      </>
                    )}
                  {settlementError?.claimId === claim.id.toString() && (
                    <p role="alert" className={styles.error}>
                      Claim {claim.id.toString()} settlement error: {settlementError.message}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {claims.length > 1 && batchSupported === false && (
              <p>Batch settlement is not supported by this router. Settle each claim separately.</p>
            )}
            {claims.length > 1 && batchSupported === true && claimApproval && (
              <>
                <ApprovalDetails
                  approval={claimApproval}
                  amounts={claimApprovalAmounts(claims.filter((claim) => !claim.settled))}
                />
                <button
                  type="button"
                  disabled={
                    !wallet.isReady ||
                    busy ||
                    result?.status === "pending" ||
                    checkpoint !== null ||
                    !!claimStorageError
                  }
                  onClick={() => void settle()}
                >
                  Sign batch settlement
                </button>
              </>
            )}
            {settlementError?.claimId === null && (
              <p role="alert" className={styles.error}>
                Batch settlement error: {settlementError.message}
              </p>
            )}
            {wallet.networkMismatch && <p role="alert">{wallet.networkMismatch}</p>}
            {!wallet.isConnected && claims.some((claim) => !claim.settled) && (
              <button
                type="button"
                disabled={wallet.isConnecting}
                onClick={() => void wallet.connect()}
              >
                Connect wallet to recover
              </button>
            )}
          </>
        )}
        {result && (
          <Link ref={resultAction} href={`/transfers/${result.txHash}`}>
            {result.status === "confirmed"
              ? "Settlement confirmed"
              : result.status === "failed"
                ? "Settlement failed"
                : "Settlement pending"}
            : view transaction
          </Link>
        )}
      </div>
    </section>
  );
}
