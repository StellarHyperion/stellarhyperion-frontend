"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatUnits } from "@hyperion/protocol";
import { fetchClaims } from "../../api";
import { STELLAR_DEPLOYMENT, TESTNET } from "../../config/testnet";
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

const CLAIM_SELECTION_PATTERN = /^\d+(?:[\s,]+\d+)*$/;

function selectedClaimNumbers(value: string): string[] {
  const trimmed = value.trim();
  return trimmed ? [...new Set(trimmed.split(/[\s,]+/).filter(Boolean))] : [];
}

function shortIdentity(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}...${value.slice(-4)}` : value;
}

function matchesCurrentDeployment(router: string, wasmHash: string): boolean {
  return router === STELLAR_DEPLOYMENT.router && wasmHash === STELLAR_DEPLOYMENT.wasmHash;
}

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
  const [claimState, setClaimState] = useState<"fresh" | "refreshing" | "stale">("fresh");
  const settlementController = useRef<AbortController | null>(null);
  const claimReadController = useRef<AbortController | null>(null);
  const claimsRef = useRef(claims);
  useLayoutEffect(() => {
    claimsRef.current = claims;
  }, [claims]);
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
      claimReadController.current?.abort();
      claimReadController.current = null;
    };
  }, []);
  const refreshClaimState = useCallback(async () => {
    const current = claimsRef.current;
    if (!current.length || !mounted.current) return;
    const controller = new AbortController();
    claimReadController.current?.abort();
    claimReadController.current = controller;
    setClaimState("refreshing");
    try {
      const refreshed = await getClaims(current.map((claim) => claim.id));
      if (controller.signal.aborted) return;
      setClaims(refreshed);
      setReviewedAt(new Date().toISOString());
      setClaimState("fresh");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause));
      setClaimState("stale");
    } finally {
      if (controller.signal.aborted && claimReadController.current === controller) {
        claimReadController.current = null;
        setClaimState("fresh");
      }
    }
  }, []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (busy || checkpoint || claimStorageError || !claimsRef.current.length) return;
      void refreshClaimState();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      claimReadController.current?.abort();
    };
  }, [busy, checkpoint, claimStorageError, refreshClaimState]);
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
      setClaimState("fresh");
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
    claimReadController.current?.abort();
    setClaimState("fresh");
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
    claimReadController.current?.abort();
    setClaimState("fresh");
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
      claimState !== "fresh" ||
      checkpoint ||
      claimStorageError ||
      !reviewed.length
    )
      return;
    const account = wallet.address;
    claimReadController.current?.abort();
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
  const settleOne = (claim: PendingClaim) => settleReviewed([claim]);
  const settle = () => settleReviewed(claims);
  const selectedCount = selectedClaimNumbers(id).length;
  const eligibleCount = claims.filter((claim) => !claim.settled).length;
  const selectionStatus = claims.length
    ? `${claims.length} claim${claims.length === 1 ? "" : "s"} reviewed, ${eligibleCount} eligible to settle.`
    : `${selectedCount} claim number${selectedCount === 1 ? "" : "s"} selected.`;
  const reviewUnavailable = busy
    ? "Review claims is unavailable while a claim read is in progress."
    : !CLAIM_SELECTION_PATTERN.test(id.trim())
      ? "Review claims is unavailable: enter claim numbers separated by commas or spaces."
      : null;
  const reviewHelp = `${selectionStatus} ${reviewUnavailable ?? "Review claims is available."}`;
  const settleUnavailable =
    !wallet.isConnected || !wallet.isReady
      ? "Connect a wallet to settle claims."
      : busy
        ? "Settlement is unavailable while a claim read or submission is in progress."
        : claimState !== "fresh"
          ? "Settlement waits for a fresh claim state."
          : result?.status === "pending"
            ? "A settlement is already pending."
            : checkpoint
              ? "Resolve the saved settlement before requesting another signature."
              : (claimStorageError ?? null);
  const batchHelp = `${eligibleCount} of ${claims.length} reviewed claim${claims.length === 1 ? "" : "s"} will be settled. ${settleUnavailable ?? "Batch settlement is available."}`;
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
            <p className={styles.address}>
              Signed source hash: <bdi dir="ltr">{checkpoint.txHash}</bdi>
            </p>
            <p className={styles.reviewNote}>
              Saved claim deployment:{" "}
              {checkpoint.deploymentHash
                ? shortIdentity(checkpoint.deploymentHash)
                : "not recorded"}
              .{" "}
              {checkpoint.deploymentHash === STELLAR_DEPLOYMENT.wasmHash
                ? "It matches the current deployment."
                : "It is historical and differs from the current deployment. Review the current deployment below before approving anything."}
            </p>
            {claimSettlementIdentities(checkpoint).map((claim) => (
              <p className={styles.address} key={claim.claimId}>
                Claim <bdi dir="ltr">{claim.claimId}</bdi>: <bdi dir="ltr">{claim.amount}</bdi> base
                units of <bdi dir="ltr">{claim.token}</bdi>, recipient{" "}
                <bdi dir="ltr">{claim.recipient}</bdi>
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
        <div className={styles.claimCheckpoint}>
          <p className={styles.reviewNote}>
            Current deployment: Stellar Testnet, router {shortIdentity(TESTNET.router)}, revision{" "}
            {shortIdentity(STELLAR_DEPLOYMENT.commit)}.
          </p>
          <details>
            <summary>Inspect the current claim deployment</summary>
            <p className={styles.address}>
              Router: <CopyableAddress value={STELLAR_DEPLOYMENT.router} label="current router" />
            </p>
            <p className={styles.address}>
              Router WASM:{" "}
              <CopyableAddress
                value={STELLAR_DEPLOYMENT.wasmHash}
                label="current router WASM hash"
              />
            </p>
            <p>
              Revision {STELLAR_DEPLOYMENT.commit}, deployed at ledger{" "}
              {STELLAR_DEPLOYMENT.deployedLedger}.
            </p>
          </details>
        </div>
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
          aria-describedby="claim-review-help"
          onChange={(event) => {
            setId(event.target.value);
            setNoParkedClaims(false);
            setClaims([]);
            setReviewedAt(null);
            setBatchSupported(null);
            setInspectionError(null);
            setSettlementError(null);
            setClaimState("fresh");
          }}
          disabled={busy}
        />
        <button
          type="button"
          aria-describedby="claim-review-help"
          aria-busy={busy}
          disabled={!CLAIM_SELECTION_PATTERN.test(id.trim()) || busy}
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
        <p id="claim-review-help" role="status" aria-live="polite" className={styles.reviewNote}>
          {reviewHelp}
        </p>
        {error && (
          <p role="alert" className={styles.error}>
            {error} Claim settlement remains unavailable until the verified router deployment
            matches.
          </p>
        )}
        {claimState === "refreshing" && (
          <p role="status" aria-live="polite" className={styles.reviewNote}>
            Refreshing claim state after returning to this tab. Settlement stays unavailable until
            the fresh read completes.
          </p>
        )}
        {claimState === "stale" && (
          <div className={styles.claimCheckpoint}>
            <p role="status" aria-live="polite" className={styles.reviewNote}>
              Claim state could not be refreshed after returning to this tab. Settlement stays
              unavailable until a fresh read succeeds.
            </p>
            <button type="button" disabled={busy} onClick={() => void refreshClaimState()}>
              Refresh claim state
            </button>
          </div>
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
                    Claim <bdi dir="ltr">{claim.id.toString()}</bdi> recipient:{" "}
                    <CopyableAddress value={claim.recipient} label="claim recipient" />
                  </p>
                  <p>
                    Amount:{" "}
                    <bdi dir="ltr">
                      {claim.token === TESTNET.token
                        ? `${formatUnits(claim.amount, 7)} USDC`
                        : `${claim.amount} base units of ${claim.token}`}
                    </bdi>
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
                    <bdi dir="ltr">
                      {claim.sourceTxHash ?? "unknown (not supplied by the contract)"}
                    </bdi>
                  </p>
                  <p>
                    Source association:{" "}
                    <bdi dir="ltr">
                      {claim.sourceTransferId ?? "unknown (not supplied by the contract)"}
                    </bdi>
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
                  <p className={styles.reviewNote}>
                    {matchesCurrentDeployment(claim.deployment.router, claim.deployment.wasmHash)
                      ? "This claim matches the current deployment above."
                      : "This claim was verified against a different deployment. Its historical context is not the current deployment above."}
                  </p>
                  {(claims.length === 1 || batchSupported === false) &&
                    !claim.settled &&
                    claim.eligibility.status !== "unknown" &&
                    claimApproval &&
                    claimState === "fresh" && (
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
            {claims.length > 1 &&
              batchSupported === true &&
              claimApproval &&
              claimState === "fresh" && (
                <>
                  <ApprovalDetails
                    approval={claimApproval}
                    amounts={claimApprovalAmounts(claims.filter((claim) => !claim.settled))}
                  />
                  <button
                    type="button"
                    aria-describedby="claim-batch-help"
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
                  <p
                    id="claim-batch-help"
                    role="status"
                    aria-live="polite"
                    className={styles.reviewNote}
                  >
                    {batchHelp}
                  </p>
                </>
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
