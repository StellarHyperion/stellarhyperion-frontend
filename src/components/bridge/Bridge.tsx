"use client";
import {
  ApprovalDetails,
  ApprovalPhaseStatus,
  approvalInputChangeSummary,
  type ExactApprovalAmount,
} from "./ApprovalDetails";
import { CheckpointRecoveryInspector } from "./CheckpointRecoveryInspector";
import { rememberLocalTransfer } from "../../lib/local-transfers";
import { FeeUnavailableError } from "../../lib/relay-budget";
import { fetchTransferByTx, localTransferMatches } from "../../api/backend";
import { getExplorerUrl } from "../../lib/format";
import { deliveryProofState } from "../../lib/proof-state";
import { Dialog } from "../common/Dialog";

import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatUnits, parseUnits } from "@hyperion/protocol";
import type { message as messagesFn } from "../../lib/messages";
import { useVisibilityPoll } from "../../lib/visibility-poll";
import {
  TESTNET,
  archivedRouterFor,
  TESTNET_CONFIGURATION_FINGERPRINT,
  destinationFor,
  destinationDecimals,
  type BridgeRoute,
  type DestinationKey,
} from "../../config/testnet";
import {
  errorMessage,
  createReviewedIntentSnapshot,
  quoteTransfer,
  readLane,
  resolveCheckpointTransaction,
  type CheckpointRecoveryResult,
  simulateBridgeOut,
  submitBridgeOut,
  TransferLimitError,
  validateRecipient,
  QuoteChangedError,
  quoteBreakdown,
  type FlowLimitDiagnostic,
  type LaneState,
  type LiveQuote,
  type QuoteDiff,
  type ReviewedIntentSnapshot,
  type SimulatedOperation,
  type SubmissionReconciliation,
  type TransactionPhase,
  type TransactionResult,
  reviewedIntentMatches,
} from "../../contracts";
import {
  USDC,
  XLM,
  accountAssets,
  accountTrustlineReserve,
  issuerVerificationLabel,
  isCanonicalUsdc,
  conversionExecutionIntent,
  conversionRoute,
  quoteTrade,
  conversionPathIssue,
  spendableBalance,
  requireRecoveredUsdc,
  submitConversion,
  stellarAsset,
  trustlineLabel,
  xlmShortfall,
  trustlineReserveImpact,
  type Conversion,
  type ConversionPathComparison,
  type SourceAsset,
  type TradeQuote,
  type TrustlineReservePreview,
} from "../../contracts/assets";
import { planMaxUsdcAmount, planMaxSourceAmount, XLM_MINIMUM_RESERVE } from "../../lib/max-planner";
import { validateAmount } from "../../lib/amount-validation";
import { balanceShortcutLabel, createBalanceShortcutContext } from "../../lib/balance-shortcuts";
import { normalizePastedAmount } from "../../lib/amount-paste";
import {
  checkpointNetworkMatches,
  exportCheckpoint,
  checkpointForAsset,
  acquireOperationOwnership,
  getOperationOwnership,
  commitCheckpoint,
  dismissCheckpoint,
  useCheckpointStorageError,
  assertCheckpointStorage,
  useTransferCheckpoint,
  getTransferCheckpoint,
  checkpointIdentity,
  checkpointRecoveryIssue,
  useCheckpointRecordInspection,
  type TransferCheckpoint,
} from "../../contracts/checkpoint";
import { AsyncGeneration } from "../../lib/async-generation";
import { useStellarWallet } from "../../wallets";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import { WalletReturnNotice } from "../../wallets/stellar/WalletReturnNotice";
import { WALLET_BRIDGE_DRAFT_EVENT } from "../../lib/wallet-bridge-link";
import {
  AssetIcon,
  CopyableAddress,
  DestinationPicker,
  ReviewDialog,
  SourceAssetPicker,
} from "./AssetPicker";
import styles from "./Bridge.module.css";
import { amountLabel, phaseMessage, recoveryMessage } from "../../lib/messages";
import { runtimeSigningAvailable } from "../../lib/runtime-capabilities";
import { RECIPIENT_FORMAT_EXAMPLES, shouldShowRecipientExample } from "../../lib/recipient-format";
import {
  nextRouteCapabilityChange,
  routeAvailabilityExplanation,
  routeCapabilityKey,
  routeCapabilityState,
  type RouteCapabilityChange,
  type RouteCapabilityTracker,
} from "../../lib/route-availability";
import {
  canResetUnsignedBridgeDraft,
  hasUnsignedBridgeDraft,
  resetUnsignedBridgeDraft,
  type UnsignedBridgeDraft,
} from "../../lib/bridge-draft";
import {
  useMessages,
  useRuntimeCapabilities,
  useTranslations,
} from "../../lib/runtime-capabilities-context";

const provider = (route: number) => (route === 0 ? "Circle CCTP" : "Axelar ITS");
// Asset discovery pages are merged by issuer/code identity; selection is keyed by that identity so it survives later page arrivals.
const receiveSymbol = (route: number) => (route === 0 ? "USDC" : "USDC (ITS)");
const amountShortcuts = [25, 50, 75, 100] as const;

function makeReviewedIntent(
  account: string,
  asset: Pick<SourceAsset, "id" | "code" | "issuer">,
  recipient: string,
  bridge: LiveQuote,
  sourceAmount: bigint,
  sourceMaximum: bigint | null,
  stage: "conversion" | "bridge",
  destination: DestinationKey = bridge.destination,
  route: BridgeRoute = bridge.route,
): ReviewedIntentSnapshot {
  return createReviewedIntentSnapshot({
    account,
    asset: { id: asset.id, code: asset.code, issuer: asset.issuer },
    destination,
    route,
    recipient: validateRecipient(recipient),
    amount: bridge.requestedAmount,
    sourceDebit: bridge.grossAmount,
    protocolFee: bridge.fee,
    netAmount: bridge.netAmount,
    representableAmount: bridge.representableAmount,
    adapter: bridge.adapter,
    minimum: bridge.destinationAmount,
    providerBudget: bridge.relayGas,
    estimatedProviderBudget: bridge.estimatedRelayGas ?? bridge.relayGas,
    sourceAmount,
    sourceMaximum,
    stage,
  });
}

export interface BridgeFormParams {
  amount: string;
  recipient: string;
  destination: DestinationKey;
  route: BridgeRoute;
  source: SourceAsset;
}

// Bounded public form state: only these keys are part of a shareable bridge link.
// Checkpoints, signatures and submission intent are deliberately excluded.
export function parseBridgeFormParams(search: string): BridgeFormParams | null {
  if (search.length > 2048) return null;
  const params = new URLSearchParams(search);
  if (["a", "r", "d", "t", "s"].some((key) => params.getAll(key).length > 1)) return null;
  const amount = params.get("a") ?? "";
  const recipient = params.get("r") ?? "";
  const destinationRaw = params.get("d");
  const routeRaw = params.get("t");
  const sourceRaw = params.get("s");

  let destination: DestinationKey = "sepolia";
  if (destinationRaw) {
    try {
      destination = destinationFor(destinationRaw).key;
    } catch {
      return null;
    }
  }

  let route: BridgeRoute = 1;
  if (routeRaw) {
    if (routeRaw === "0") route = 0;
    else if (routeRaw === "1") route = 1;
    else return null;
  }

  if (amount.length > 64 || recipient.length > 42 || (sourceRaw?.length ?? 0) > 128) return null;
  if (amount) {
    try {
      if (!/^\d+(?:\.\d{1,7})?$/.test(amount)) return null;
      const value = parseUnits(amount, 7);
      if (value <= 0n || value > (1n << 63n) - 1n) return null;
    } catch {
      return null;
    }
  }
  if (recipient) {
    try {
      validateRecipient(recipient, destination);
    } catch {
      return null;
    }
  }
  if (!destinationFor(destination).routes.includes(route)) return null;
  let source: SourceAsset = USDC;
  if (sourceRaw) {
    if (sourceRaw === XLM.id) {
      source = XLM;
    } else if (sourceRaw === USDC.id) {
      source = USDC;
    } else {
      const parts = sourceRaw.split(":");
      if (parts.length !== 2) return null;
      const [code, issuer] = parts;
      if (!code || !issuer) return null;
      const candidate: SourceAsset = {
        id: sourceRaw,
        code,
        issuer,
        verification: "horizon-search",
        trustline: "not-checked",
      };
      try {
        stellarAsset(candidate);
      } catch {
        return null;
      }
      source = candidate;
    }
  }

  return { amount, recipient, destination, route, source };
}

function buildBridgeApprovalAmounts({
  bridge,
  source,
  sourceAmount,
  conversion,
  addTrustline,
  impact,
  simulation,
  message,
}: {
  bridge: LiveQuote;
  source?: { code: string };
  sourceAmount?: bigint;
  conversion?: Conversion | null;
  addTrustline?: boolean;
  impact?: {
    addsTrustline: boolean;
    trustlineReserve: bigint;
    networkFee: bigint;
    sourceSpend: bigint;
    projectedSpendable: bigint;
  } | null;
  simulation?: SimulatedOperation | null;
  message: (key: Parameters<typeof messagesFn>[0]) => string;
}): ExactApprovalAmount[] {
  const breakdown = quoteBreakdown(bridge);
  const items: ExactApprovalAmount[] = [];
  if (sourceAmount !== undefined && source) {
    items.push({
      label: message(conversion ? "reviewSendMaximum" : "reviewSend"),
      raw: sourceAmount,
      decimals: 7,
      unit: source.code,
      kind: conversion ? "maximum" : "exact",
    });
  }
  items.push(
    {
      label: message("sourceDebitLabel"),
      raw: breakdown.actualSourceDebit,
      decimals: 7,
      unit: "USDC",
      kind: "exact",
    },
    {
      label: message("protocolFeeLabel"),
      raw: breakdown.protocolFee,
      decimals: 7,
      unit: "USDC",
      kind: "exact",
    },
  );
  if (breakdown.retainedDust > 0n) {
    items.push({
      label: "Stays in your wallet",
      raw: breakdown.retainedDust,
      decimals: 7,
      unit: "USDC",
      kind: "exact",
    });
  }
  if (bridge.estimatedRelayGas !== undefined) {
    items.push({
      label: message(bridge.route === 0 ? "circleEstimateLabel" : "axelarEstimateLabel"),
      raw: bridge.estimatedRelayGas,
      decimals: 7,
      unit: bridge.route === 0 ? "USDC" : "XLM",
      kind: "estimate",
    });
  }
  items.push({
    label: message(bridge.route === 0 ? "circleBudgetLabel" : "axelarBudgetLabel"),
    raw: bridge.relayGas,
    decimals: 7,
    unit: bridge.route === 0 ? "USDC" : "XLM",
    kind: "maximum",
  });
  if (simulation) {
    items.push(
      {
        label: message("resourceFeeLabel"),
        raw: simulation.resourceFee,
        decimals: 7,
        unit: "XLM",
        kind: "estimate",
      },
      {
        label: message("networkFeeLabel"),
        raw: simulation.networkFee,
        decimals: 7,
        unit: "XLM",
        kind: "estimate",
      },
    );
  }
  if (conversion) {
    const intent = conversionExecutionIntent(conversion, Boolean(addTrustline));
    items.push(
      {
        label: "Conversion USDC output",
        raw: intent.destinationAmount,
        decimals: 7,
        unit: "USDC",
        kind: "exact",
      },
      {
        label: "Conversion source maximum",
        raw: intent.sourceMax,
        decimals: 7,
        unit: intent.source.code,
        kind: "maximum",
      },
    );
  }
  if (impact) {
    if (impact.addsTrustline) {
      items.push({
        label: "USDC trustline reserve",
        raw: impact.trustlineReserve,
        decimals: 7,
        unit: "XLM",
        kind: "exact",
      });
    }
    items.push({
      label: "Projected spendable XLM after signing",
      raw: impact.projectedSpendable,
      decimals: 7,
      unit: "XLM",
      kind: "estimate",
    });
  }
  items.push({
    label: message("receivedMinimumLabel"),
    raw: bridge.destinationAmount,
    decimals: destinationDecimals(bridge.route),
    unit: receiveSymbol(bridge.route),
    kind: "minimum",
  });
  return items;
}

function QuoteDetails({
  quote,
  simulation,
  simulating,
  simulationError,
}: {
  quote: LiveQuote;
  simulation?: SimulatedOperation | null;
  simulating?: boolean;
  simulationError?: string | null;
}) {
  const message = useMessages();
  const translations = useTranslations();
  const resourceFee = simulation?.resourceFee;
  const networkFee = simulation?.networkFee;
  const breakdown = quoteBreakdown(quote);

  return (
    <>
      <dl className={styles.summary}>
        <div>
          <dt>{message("sourceDebitLabel")}</dt>
          <dd>
            <bdi dir="ltr">{amountLabel(breakdown.actualSourceDebit, 7, "USDC", translations)}</bdi>
          </dd>
        </div>
        <div>
          <dt>{message("protocolFeeLabel")}</dt>
          <dd>
            <bdi dir="ltr">{amountLabel(breakdown.protocolFee, 7, "USDC", translations)}</bdi>
          </dd>
        </div>
        {breakdown.retainedDust > 0n && (
          <div>
            <dt>Stays in your wallet</dt>
            <dd>
              <bdi dir="ltr">{amountLabel(breakdown.retainedDust, 7, "USDC", translations)}</bdi>
            </dd>
          </div>
        )}
        <div>
          <dt>{message(quote.route === 0 ? "circleEstimateLabel" : "axelarEstimateLabel")}</dt>
          <dd>
            <bdi dir="ltr">
              {amountLabel(
                quote.estimatedRelayGas ?? quote.relayGas,
                7,
                quote.route === 0 ? "USDC" : "XLM",
                translations,
              )}
            </bdi>
          </dd>
        </div>
        <div>
          <dt>{message(quote.route === 0 ? "circleBudgetLabel" : "axelarBudgetLabel")}</dt>
          <dd>
            <bdi dir="ltr">
              {amountLabel(quote.relayGas, 7, quote.route === 0 ? "USDC" : "XLM", translations)}
            </bdi>
          </dd>
        </div>
        {resourceFee !== undefined && (
          <div>
            <dt>{message("resourceFeeLabel")}</dt>
            <dd>
              <bdi dir="ltr">{amountLabel(resourceFee, 7, "XLM", translations)}</bdi>
            </dd>
          </div>
        )}
        {networkFee !== undefined && (
          <div>
            <dt>{message("networkFeeLabel")}</dt>
            <dd>
              <bdi dir="ltr">{amountLabel(networkFee, 7, "XLM", translations)}</bdi>
            </dd>
          </div>
        )}
        {simulating && (
          <div>
            <dt>{message("resourceFeeLabel")}</dt>
            <dd>Estimating simulation...</dd>
          </div>
        )}
        {simulationError && (
          <div>
            <dt>Simulation status</dt>
            <dd>Simulation failed</dd>
          </div>
        )}
        <div>
          <dt>{message("receivedMinimumLabel")}</dt>
          <dd>
            <bdi dir="ltr">
              {amountLabel(
                quote.destinationAmount,
                destinationDecimals(quote.route),
                receiveSymbol(quote.route),
                translations,
              )}
            </bdi>
          </dd>
        </div>
        <div>
          <dt>Refund disclosure</dt>
          <dd>{quote.route === 0 ? "Provider-dependent" : "Provider-dependent; not guaranteed"}</dd>
        </div>
      </dl>
      <details className={styles.routeDetails}>
        <summary>
          <span>Source and destination network-fee comparison</span>
          <span>
            Fee comparison <ChevronDown size={13} aria-hidden="true" />
          </span>
        </summary>
        <dl className={styles.summary} aria-label="Source and destination network fees">
          <div>
            <dt>Source Stellar network fee</dt>
            <dd>
              {networkFee !== undefined ? (
                <bdi dir="ltr">{amountLabel(networkFee, 7, "XLM", translations)}</bdi>
              ) : simulating ? (
                "Simulation pending"
              ) : (
                "Unknown; no verified simulation value"
              )}
            </dd>
          </div>
          <div>
            <dt>Destination network fee</dt>
            <dd>Unknown; no verified destination fee is available in this quote.</dd>
          </div>
          <div>
            <dt>Source token debit</dt>
            <dd>
              <bdi dir="ltr">
                {amountLabel(breakdown.actualSourceDebit, 7, "USDC", translations)}
              </bdi>
            </dd>
          </div>
          <div>
            <dt>Provider relay budget (separate)</dt>
            <dd>
              <bdi dir="ltr">
                {amountLabel(quote.relayGas, 7, quote.route === 0 ? "USDC" : "XLM", translations)}
              </bdi>
            </dd>
          </div>
        </dl>
        <p className={styles.reviewNote}>
          The Stellar network fee is shown separately from the USDC source-token debit. Destination
          network fees are not estimated or invented when verified data is unavailable. Provider
          relay budgets are distinct from network fees.
        </p>
      </details>
    </>
  );
}

function QuoteDiffDetails({ diff }: { diff: QuoteDiff }) {
  return (
    <>
      <h3>
        {diff.materialWorsening
          ? "Refreshed quote changed: review required"
          : "Refreshed quote changed"}
      </h3>
      <p className={styles.reviewNote}>
        Compare fees, the receive minimum and provider budgets with the quote you reviewed.
      </p>
      <dl className={styles.summary} aria-label="Quote field differences">
        {diff.fields.map((field) => (
          <div
            key={field.key}
            className={
              field.direction === "worse"
                ? styles.diffWorse
                : field.direction === "better"
                  ? styles.diffBetter
                  : undefined
            }
          >
            <dt>{field.label}</dt>
            <dd>
              <bdi dir="ltr">{field.reviewedDisplay}</bdi>{" "}
              <ArrowRight size={11} aria-hidden="true" />{" "}
              <bdi dir="ltr">{field.refreshedDisplay}</bdi>
              <span className={styles.diffKind}>
                {field.direction === "worse"
                  ? "Worse"
                  : field.direction === "better"
                    ? "Better"
                    : "Changed"}
              </span>
              {field.delta !== null && (
                <span className={styles.diffDelta}>
                  {field.delta > 0n ? "+" : ""}
                  {field.delta.toString()}{" "}
                  {field.delta === 1n || field.delta === -1n ? "base unit" : "base units"}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.reviewNote}>
        Your reviewed minimum and provider budget stay fixed in the signed transaction.
      </p>
    </>
  );
}

function RouteComparison({
  routes,
  selected,
  onSelect,
}: {
  routes: TradeQuote["routes"];
  selected: BridgeRoute;
  onSelect: (route: BridgeRoute) => void;
}) {
  return (
    <div className={styles.routeComparison} aria-label="Live route comparison">
      <p className={styles.comparisonTitle}>Live route comparison</p>
      {routes.map((candidate) => (
        <button
          type="button"
          key={candidate.route}
          className={styles.routeOption}
          disabled={!candidate.quote}
          aria-pressed={candidate.route === selected}
          onClick={() => {
            if (candidate.quote) onSelect(candidate.route);
          }}
        >
          <span>
            <strong>{provider(candidate.route)}</strong>
            <small>
              {candidate.quote
                ? `${formatUnits(candidate.quote.destinationAmount, destinationDecimals(candidate.route))} ${receiveSymbol(candidate.route)} · ${candidate.route === 0 ? "USDC" : "XLM"} gas`
                : `Unavailable: ${candidate.error ?? "No live price"}`}
            </small>
          </span>
          {candidate.quote && <ChevronDown size={14} aria-hidden="true" />}
        </button>
      ))}
      <p className={styles.assetNote}>
        Each option uses a live quote and a distinct destination representation. Select a route to
        review its exact fee and receive minimum before signing.
      </p>
    </div>
  );
}

function ConversionIntent({
  conversion,
  addTrustline,
}: {
  conversion: Conversion;
  addTrustline: boolean;
}) {
  const intent = conversionExecutionIntent(conversion, addTrustline);
  return (
    <section className={styles.conversionIntent} aria-label="Conversion execution intent">
      <h3>Conversion execution intent</h3>
      <p>
        {intent.operation}: receive exactly{" "}
        <bdi dir="ltr">{formatUnits(intent.destinationAmount, 7)}</bdi> USDC while spending no more
        than <bdi dir="ltr">{formatUnits(intent.sourceMax, 7)}</bdi> {intent.source.code}.
      </p>
      <ol className={styles.conversionPath} aria-label="Conversion route">
        {conversionRoute(conversion).map((asset, index, route) => (
          <li key={`${asset.id}-${index}`} className={styles.conversionStep}>
            <strong>{asset.code}</strong>
            {asset.issuer && (
              <span className={styles.address} dir="ltr">
                {asset.issuer}
              </span>
            )}
            {index < route.length - 1 && <ArrowRight size={13} aria-hidden="true" />}
          </li>
        ))}
      </ol>
      <PathComparisonEvidence
        comparison={conversion.pathComparison}
        sourceMax={intent.sourceMax}
        sourceCode={intent.source.code}
      />
      <p>
        {intent.addTrustline
          ? "This transaction also creates the canonical USDC trustline."
          : "The canonical USDC trustline already exists."}
      </p>
    </section>
  );
}

function PathComparisonEvidence({
  comparison,
  sourceMax,
  sourceCode,
}: {
  comparison: ConversionPathComparison;
  sourceMax: bigint;
  sourceCode: string;
}) {
  return (
    <details className={styles.pathComparison}>
      <summary>
        Compared {comparison.eligiblePaths} valid of {comparison.returnedPaths} Horizon paths;{" "}
        {comparison.excludedPaths} excluded
      </summary>
      <p>
        Selected exact output: <bdi dir="ltr">{formatUnits(comparison.selectedOutput, 7)}</bdi>{" "}
        USDC. Candidates had to match the requested source amount, source identity, and canonical
        USDC destination; the reviewed transaction still spends no more than{" "}
        <bdi dir="ltr">{formatUnits(sourceMax, 7)}</bdi> {sourceCode}. Equal outputs are resolved by
        issuer-qualified path identity.
      </p>
      {comparison.diagnostics.length > 0 ? (
        <ul>
          {comparison.diagnostics.map(({ responseIndex, reason }) => (
            <li key={`${responseIndex}-${reason}`}>
              {responseIndex === null ? reason : `Path ${responseIndex + 1} excluded: ${reason}`}
            </li>
          ))}
          {comparison.omittedDiagnostics > 0 && (
            <li>{comparison.omittedDiagnostics} additional exclusions omitted.</li>
          )}
        </ul>
      ) : (
        <p>No returned paths were excluded.</p>
      )}
    </details>
  );
}

function ConversionDetails({ conversion }: { conversion: NonNullable<TradeQuote["conversion"]> }) {
  const path = [conversion.source, ...conversion.path, USDC]
    .map((asset) =>
      asset.issuer
        ? `${asset.code} (${asset.issuer.slice(0, 7)}...${asset.issuer.slice(-7)})`
        : asset.code,
    )
    .join(" -> ");
  return (
    <>
      <p className={styles.assetNote}>
        Convert up to <bdi dir="ltr">{formatUnits(conversion.sourceMax, 7)}</bdi>{" "}
        {conversion.source.code} into at least{" "}
        <bdi dir="ltr">{formatUnits(conversion.usdcAmount, 7)}</bdi> Stellar USDC. Quoted path:{" "}
        {path}. Liquidity is rechecked immediately before wallet approval; signing is blocked if
        this minimum cannot be met.
      </p>
      <PathComparisonEvidence
        comparison={conversion.pathComparison}
        sourceMax={conversion.sourceMax}
        sourceCode={conversion.source.code}
      />
    </>
  );
}

function recoveryDialogKey(checkpoint: TransferCheckpoint): string {
  return JSON.stringify([checkpointIdentity(checkpoint), checkpoint.revision ?? 0]);
}

type RecoveryDelivery = "not-indexed" | "pending" | "unverified" | "unavailable" | "delivered";

function PendingTransferDialog({
  checkpoint,
  busy,
  sourceResult,
  onStopWaiting,
  onAdvance,
  onReset,
}: {
  checkpoint: TransferCheckpoint;
  busy: boolean;
  sourceResult: TransactionResult | null;
  onStopWaiting: (() => void) | undefined;
  onAdvance: (checkpoint: TransferCheckpoint) => void;
  onReset: (dismiss?: boolean) => Promise<void>;
}) {
  const wallet = useStellarWallet();
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<
    (CheckpointRecoveryResult & { txHash: string; owner: string }) | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<LiveQuote | null>(null);
  const [reviewedAt, setReviewedAt] = useState<string | null>(null);
  const currentAccount = useRef(wallet.address);
  useLayoutEffect(() => {
    currentAccount.current = wallet.address;
  }, [wallet.address]);
  const [cardSimulation, setCardSimulation] = useState<SimulatedOperation | null>(null);
  const [cardSimulating, setCardSimulating] = useState(false);
  const [cardSimError, setCardSimError] = useState<string | null>(null);
  const [reviewedIntent, setReviewedIntent] = useState<ReviewedIntentSnapshot | null>(null);
  const [cardDiff, setCardDiff] = useState<QuoteDiff | null>(null);
  const [delivery, setDelivery] = useState<RecoveryDelivery | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const message = useMessages();
  const translations = useTranslations();
  const runtime = useRuntimeCapabilities();
  const archivedDeployment = archivedRouterFor(checkpoint.router);
  const activeDeployment = checkpoint.router === TESTNET.router && !archivedDeployment;
  const sameAccount = wallet.address === checkpoint.account;
  const sameNetwork = checkpointNetworkMatches(checkpoint);
  const integrityIssue = checkpointRecoveryIssue(checkpoint);
  const actionRef = useRef<HTMLButtonElement>(null);
  const recoveryMessageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const focus = () => {
      if (review) return;
      const action = actionRef.current;
      if (action && !action.disabled) action.focus();
      else recoveryMessageRef.current?.focus();
    };
    let frame = requestAnimationFrame(focus);
    const requestFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(focus);
    };
    const onHashChange = () => {
      if (window.location.hash === "#pending-recovery") requestFocus();
    };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("hyperion:recovery-focus", requestFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("hyperion:recovery-focus", requestFocus);
    };
  }, [busy, checking, checkpoint.txHash, confirmingCancel, review]);
  const recoveryOwner = JSON.stringify([checkpoint, wallet.address]);
  const ownerRef = useRef(recoveryOwner);
  const requestRef = useRef<AbortController | null>(null);
  const navigationEpoch = useRef(0);
  const confirmationEpoch = useRef<number | null>(null);
  useEffect(() => {
    const interrupt = () => {
      navigationEpoch.current += 1;
      confirmationEpoch.current = null;
      requestRef.current?.abort();
      requestRef.current = null;
      setConfirmingCancel(false);
      setChecking(false);
      setReview(null);
      setReviewedIntent(null);
      setCardSimulation(null);
      setCardSimError(null);
      setCardDiff(null);
    };
    window.addEventListener("popstate", interrupt);
    window.addEventListener("hashchange", interrupt);
    return () => {
      window.removeEventListener("popstate", interrupt);
      window.removeEventListener("hashchange", interrupt);
    };
  }, []);
  useLayoutEffect(() => {
    ownerRef.current = recoveryOwner;
    requestRef.current?.abort();
    requestRef.current = null;
    return () => {
      requestRef.current?.abort();
    };
  }, [recoveryOwner]);
  const visibleCurrent = checked?.owner === recoveryOwner ? checked : null;
  const sourceStatus = integrityIssue
    ? undefined
    : sourceResult?.txHash === checkpoint.txHash && sourceResult.status !== "pending"
      ? sourceResult.status
      : visibleCurrent?.status;
  const waitingForDelivery = checkpoint.stage === "bridge" && sourceStatus === "confirmed";
  const delivered = delivery === "delivered";
  const terminal = !integrityIssue && (delivered || sourceStatus === "failed");
  const readDelivery = async (signal: AbortSignal) => {
    try {
      const record = await fetchTransferByTx(checkpoint.txHash, signal);
      if (signal.aborted) return;
      if (!record) {
        setDelivery("not-indexed");
      } else if (
        record.proofRevision?.status === "invalidated" ||
        !localTransferMatches({ checkpoint, sourceStatus: "confirmed" }, record)
      ) {
        setDelivery("unverified");
      } else if (deliveryProofState(record, null) === "delivered") {
        setDelivery("delivered");
        setConfirmingCancel(false);
        setError(null);
      } else {
        setDelivery(
          record.destination.delivered ||
            record.stage === "delivered" ||
            record.stage === "failed" ||
            record.stage === "parked" ||
            record.stage === "settled"
            ? "unverified"
            : "pending",
        );
      }
    } catch {
      if (!signal.aborted) setDelivery("unavailable");
    }
  };
  useVisibilityPoll(
    readDelivery,
    12_000,
    60_000,
    recoveryOwner,
    0,
    waitingForDelivery && sameNetwork && !terminal && !busy && !checking && !confirmingCancel,
  );
  const check = async () => {
    if (checking || busy || requestRef.current) return;
    if (integrityIssue) {
      setError(integrityIssue);
      return;
    }
    if (!sameNetwork) {
      setError(
        "This checkpoint belongs to a different Stellar network. Reconnect to Testnet before checking it.",
      );
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    const owner = recoveryOwner;
    const epoch = navigationEpoch.current;
    const active = () => {
      const saved = getTransferCheckpoint();
      return (
        !controller.signal.aborted &&
        epoch === navigationEpoch.current &&
        ownerRef.current === owner &&
        saved !== null &&
        checkpointIdentity(saved) === checkpointIdentity(checkpoint) &&
        (saved.revision ?? 0) === (checkpoint.revision ?? 0)
      );
    };
    setChecking(true);
    setError(null);
    let conversionConfirmed = false;
    try {
      if (waitingForDelivery) {
        await readDelivery(controller.signal);
        return;
      }
      const result = await resolveCheckpointTransaction(checkpoint, controller.signal);
      if (!active()) return;
      setReview(null);
      setReviewedAt(null);
      setReviewedIntent(null);
      setCardSimulation(null);
      setCardDiff(null);
      setChecked({ ...result, txHash: checkpoint.txHash, owner });
      if (checkpoint.stage === "bridge")
        await rememberLocalTransfer({
          checkpoint,
          sourceStatus:
            result.status === "confirmed" || result.status === "failed" ? result.status : "unknown",
        });
      if (result.status === "unknown") {
        setError(result.message);
        return;
      }
      if (
        result.status === "confirmed" &&
        checkpoint.stage === "conversion" &&
        sameAccount &&
        activeDeployment
      ) {
        if (!runtimeSigningAvailable(runtime.capabilities, checkpoint.route))
          throw new Error(message("staticFeeUnavailable"));
        conversionConfirmed = true;
        await requireRecoveredUsdc(
          checkpoint.account,
          BigInt(checkpoint.bridgeAmount),
          controller.signal,
        );
        if (!active()) return;
        const nextQuote = await quoteTransfer(
          checkpoint.destination,
          BigInt(checkpoint.bridgeAmount),
          checkpoint.route,
        );
        if (!active()) return;
        setReview(nextQuote);
        setReviewedAt(new Date().toISOString());
        setReviewedIntent(
          makeReviewedIntent(
            checkpoint.account,
            USDC,
            checkpoint.recipient,
            nextQuote,
            nextQuote.requestedAmount,
            null,
            "bridge",
            checkpoint.destination,
            checkpoint.route,
          ),
        );
        setCardSimulating(true);
        setCardSimError(null);
        try {
          const sim = await simulateBridgeOut(checkpoint.account, nextQuote, checkpoint.recipient);
          if (!active()) return;
          setCardSimulation(sim);
        } catch (cause) {
          if (active()) {
            setCardSimulation(null);
            setCardSimError(errorMessage(cause));
          }
        } finally {
          if (active()) setCardSimulating(false);
        }
      }
    } catch (cause) {
      if (active())
        setError(
          conversionConfirmed
            ? message("conversionPreparationFailed", { reason: errorMessage(cause) })
            : errorMessage(cause),
        );
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      // Busy UI state is safe to release even when identity invalidated this read.
      setChecking(false);
      setCardSimulating(false);
    }
  };
  const continueBridge = async () => {
    if (integrityIssue) {
      setError(integrityIssue);
      return;
    }
    if (!runtimeSigningAvailable(runtime.capabilities, checkpoint.route)) {
      setError(message("runtimeUnknown"));
      return;
    }
    if (
      !review ||
      !reviewedIntent ||
      checked?.owner !== recoveryOwner ||
      checked.status !== "confirmed" ||
      !sameAccount ||
      !sameNetwork ||
      checking ||
      cardSimulating ||
      !!cardSimError ||
      !cardSimulation ||
      requestRef.current
    )
      return;
    try {
      assertCheckpointStorage();
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    const owner = recoveryOwner;
    const epoch = navigationEpoch.current;
    const active = () => {
      const saved = getTransferCheckpoint();
      return (
        !controller.signal.aborted &&
        epoch === navigationEpoch.current &&
        ownerRef.current === owner &&
        saved !== null &&
        checkpointIdentity(saved) === checkpointIdentity(checkpoint) &&
        (saved.revision ?? 0) === (checkpoint.revision ?? 0)
      );
    };
    setChecking(true);
    setError(null);
    let signingLease: Awaited<ReturnType<typeof acquireOperationOwnership>> | undefined;
    try {
      signingLease = await acquireOperationOwnership(
        {
          account: checkpoint.account,
          recipient: checkpoint.recipient,
          destination: checkpoint.destination,
          route: checkpoint.route,
          bridgeAmount: checkpoint.bridgeAmount,
          stage: "bridge",
        },
        checkpoint,
      );
      if (!active()) return;
      const freshEvidence = await resolveCheckpointTransaction(checkpoint, controller.signal);
      if (!active()) return;
      if (freshEvidence.status !== "confirmed")
        throw new Error(
          "The original conversion could not be reconfirmed. Keep its checkpoint and retry the read.",
        );
      await requireRecoveredUsdc(
        checkpoint.account,
        BigInt(checkpoint.bridgeAmount),
        controller.signal,
      );
      if (!active()) return;
      const result = await submitBridgeOut(
        checkpoint.account,
        review,
        checkpoint.recipient,
        (xdr, opts) => wallet.signTransaction(xdr, { ...opts, operation: "bridge" }),
        undefined,
        { account: checkpoint.account, network: TESTNET.networkPassphrase, operation: "bridge" },
        {
          expectedAccount: checkpoint.account,
          reviewedIntent,
          getCurrentAccount: () => currentAccount.current,
          isSuperseded: () => !active(),
          onSigned: async (hash) => {
            const saved = await commitCheckpoint(
              { ...checkpoint, stage: "bridge", txHash: hash },
              checkpoint,
            );
            if (saved) {
              onAdvance(saved);
              await rememberLocalTransfer({ checkpoint: saved, sourceStatus: "unknown" });
            }
          },
        },
        cardSimulation,
        controller.signal,
        (diff) => {
          if (active()) setCardDiff(diff);
        },
      );
      if (active()) {
        setChecked(
          result.status === "pending"
            ? null
            : {
                ...result,
                status: result.status === "confirmed" ? "confirmed" : "failed",
                owner,
                source: "rpc",
                message: recoveryMessage(
                  "bridge",
                  result.status === "confirmed" ? "confirmed" : "failed",
                  false,
                  translations,
                ),
              },
        );
        setReview(null);
        setReviewedAt(null);
        setReviewedIntent(null);
        setCardSimulation(null);
        setCardDiff(null);
      }
    } catch (cause) {
      if (active() && cause instanceof QuoteChangedError) {
        setCardDiff(cause.diff);
        setError(null);
      } else if (active()) {
        const reason = errorMessage(cause);
        setError(message("conversionAttemptFailed", { reason }));
      }
    } finally {
      signingLease?.release();
      if (requestRef.current === controller) requestRef.current = null;
      setChecking(false);
    }
  };
  const resetRecovered = async (dismiss = false) => {
    if (checking || busy || requestRef.current) return;
    if (dismiss && confirmationEpoch.current !== navigationEpoch.current) {
      confirmationEpoch.current = null;
      setConfirmingCancel(false);
      return;
    }
    setChecking(true);
    setError(null);
    try {
      if (
        checkpoint.stage === "bridge" &&
        (sourceStatus === "confirmed" || sourceStatus === "failed")
      )
        await rememberLocalTransfer({ checkpoint, sourceStatus });
      await onReset(dismiss);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  };
  const conversion = checkpoint.stage === "conversion";
  const canCancelBridge = conversion && sourceStatus === "confirmed";
  const reconnect = conversion && sourceStatus === "confirmed" && !sameAccount && activeDeployment;
  const destinationName = destinationFor(checkpoint.destination).name;
  const deliveryMessage =
    checking || delivery === null
      ? `Confirmed on Stellar. Checking for delivery on ${destinationName}…`
      : delivery === "unavailable"
        ? "Confirmed on Stellar. Hyperion couldn’t check delivery. You can check the destination wallet below."
        : delivery === "not-indexed"
          ? "Confirmed on Stellar. This transfer isn’t in Hyperion’s history yet. That doesn’t mean it failed."
          : delivery === "unverified"
            ? "Confirmed on Stellar. Hyperion couldn’t verify a matching destination payment."
            : `Confirmed on Stellar. Delivery on ${destinationName} hasn’t been verified yet.`;
  const title = integrityIssue
    ? "Invalid saved transfer"
    : delivered
      ? "Transfer delivered"
      : sourceStatus === "failed"
        ? conversion
          ? "Conversion failed"
          : "Transfer failed"
        : confirmingCancel
          ? canCancelBridge
            ? "Cancel this bridge?"
            : "Dismiss this saved record?"
          : waitingForDelivery
            ? delivery === "unavailable"
              ? "Delivery status unavailable"
              : delivery === "unverified"
                ? "Delivery not verified"
                : "Waiting for delivery"
            : conversion && sourceStatus === "confirmed"
              ? "Conversion complete"
              : "Check your transfer";
  const status = integrityIssue
    ? "This saved checkpoint has invalid recovery bindings. Inspect its details; continuation is blocked and no transaction will be resubmitted."
    : delivered
      ? `Your transfer arrived on ${destinationName}.`
      : sourceStatus === "failed"
        ? "The transaction failed on Stellar. Nothing was sent to the destination."
        : confirmingCancel
          ? canCancelBridge
            ? "The conversion is complete. Your USDC stays in your Stellar wallet and won’t be sent."
            : "This lets you start a new transfer. It does not cancel anything already sent to Stellar. Check your wallet activity before retrying the same transfer."
          : busy
            ? "Waiting for Stellar to confirm your transaction."
            : !sameNetwork
              ? archivedDeployment
                ? "This transfer was saved on an older bridge. Keep the transaction details for recovery."
                : "This transfer was saved on another network. Keep the transaction details for recovery."
              : waitingForDelivery
                ? deliveryMessage
                : reconnect
                  ? "Connect the wallet you used for the conversion to continue."
                  : conversion && sourceStatus === "confirmed"
                    ? activeDeployment
                      ? "Your USDC is ready. Review the bridge to send it to the destination."
                      : "The USDC is in your wallet. This saved transfer uses an older route and can’t be continued here."
                    : visibleCurrent?.status === "unknown"
                      ? "Stellar hasn’t confirmed this transaction. Check again, or dismiss the record if you weren’t expecting a transfer."
                      : "This browser saved a record, but that doesn’t mean a transfer was sent. Check its status or dismiss it.";
  return (
    <Dialog
      id="pending-recovery"
      title={title}
      footer={
        <>
          {!terminal && !busy && (
            <button
              type="button"
              className={styles.secondary}
              disabled={checking}
              onClick={() => {
                if (!confirmingCancel) {
                  setError(null);
                  confirmationEpoch.current = navigationEpoch.current;
                  setConfirmingCancel(true);
                } else if (canCancelBridge) void resetRecovered();
                else void resetRecovered(true);
              }}
            >
              {confirmingCancel
                ? canCancelBridge
                  ? "Cancel bridge"
                  : "Dismiss record"
                : canCancelBridge
                  ? "Cancel recovery"
                  : "Dismiss saved record"}
            </button>
          )}
          {(!busy || onStopWaiting) && (
            <button
              id="pending-recovery-action"
              aria-describedby="pending-recovery-message"
              aria-busy={checking}
              ref={actionRef}
              type="button"
              className={styles.primary}
              disabled={
                checking ||
                (!!integrityIssue && !confirmingCancel && !terminal) ||
                (reconnect && wallet.isConnecting) ||
                (!sameNetwork && !confirmingCancel && !terminal)
              }
              onClick={() => {
                if (busy) onStopWaiting?.();
                else if (terminal) void resetRecovered();
                else if (confirmingCancel) {
                  confirmationEpoch.current = null;
                  setConfirmingCancel(false);
                } else if (reconnect) void wallet.connect();
                else void check();
              }}
            >
              {checking && waitingForDelivery && (
                <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
              )}
              {busy
                ? message("stopWaiting")
                : checking
                  ? "Checking…"
                  : terminal
                    ? "Done"
                    : confirmingCancel
                      ? "Go back"
                      : reconnect
                        ? "Connect wallet"
                        : waitingForDelivery
                          ? "Check delivery"
                          : conversion && sourceStatus === "confirmed" && activeDeployment
                            ? "Review bridge"
                            : "Check status"}
            </button>
          )}
        </>
      }
    >
      <p
        id="pending-recovery-message"
        className={styles.reviewNote}
        ref={recoveryMessageRef}
        role={integrityIssue ? "alert" : "status"}
        tabIndex={-1}
      >
        {status}
      </p>
      {waitingForDelivery &&
        !terminal &&
        !confirmingCancel &&
        !busy &&
        sameNetwork &&
        (() => {
          const destinationWalletUrl = getExplorerUrl(
            checkpoint.destination,
            "address",
            checkpoint.recipient,
          );
          if (!destinationWalletUrl) return null;
          return (
            <a
              className={styles.transactionLink}
              href={destinationWalletUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              View destination wallet <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          );
        })()}
      {error && (confirmingCancel || visibleCurrent?.status !== "unknown") && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!confirmingCancel && !busy && (
        <details className={styles.support}>
          <summary>
            Transaction details <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className={styles.transactionIdentity}>
            <span>Source transaction on Stellar Testnet</span>
            <dl aria-label="Saved checkpoint integrity details">
              <div>
                <dt>Router</dt>
                <dd className={styles.address}>{checkpoint.router}</dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>{checkpoint.networkPassphrase ?? TESTNET.networkPassphrase}</dd>
              </div>
              <div>
                <dt>Stage</dt>
                <dd>{checkpoint.stage}</dd>
              </div>
              <div>
                <dt>Amount in stroops</dt>
                <dd className={styles.address}>{checkpoint.bridgeAmount}</dd>
              </div>
              <div>
                <dt>Destination</dt>
                <dd>
                  {checkpoint.destination} · route {checkpoint.route}
                </dd>
              </div>
            </dl>
            <div className={styles.transactionIdentityValue}>
              <CopyableAddress value={checkpoint.txHash} label="transaction hash" />
            </div>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                let url: string | undefined;
                try {
                  const blob = new Blob([exportCheckpoint(checkpoint)], {
                    type: "application/json",
                  });
                  url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = `hyperion-checkpoint-${checkpoint.txHash.slice(0, 12)}.json`;
                  link.click();
                  setError(null);
                } catch {
                  setError(message("recoveryExportFailed"));
                } finally {
                  if (url) {
                    const createdUrl = url;
                    setTimeout(() => {
                      URL.revokeObjectURL(createdUrl);
                    }, 1000);
                  }
                }
              }}
            >
              {message("recoveryExport")}
            </button>
            <a
              className={styles.transactionLink}
              href={`https://stellar.expert/explorer/testnet/tx/${checkpoint.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View on Stellar Expert <ArrowUpRight size={14} aria-hidden="true" />
            </a>
            <CheckpointRecoveryInspector
              key={recoveryOwner}
              checkpoint={checkpoint}
              sourceResult={sourceResult}
            />
            {error && visibleCurrent?.status === "unknown" && <p>{error}</p>}
          </div>
        </details>
      )}
      {review && activeDeployment && checked?.owner === recoveryOwner && (
        <ReviewDialog
          onClose={() => {
            if (!checking) {
              setReview(null);
              setReviewedAt(null);
              setReviewedIntent(null);
              setCardSimulation(null);
              setCardSimError(null);
            }
          }}
          footer={
            <>
              <button
                type="button"
                className={styles.secondary}
                disabled={checking}
                onClick={() => {
                  setReview(null);
                  setReviewedAt(null);
                  setCardSimulation(null);
                  setCardSimError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={
                  !runtimeSigningAvailable(runtime.capabilities, checkpoint.route) ||
                  checking ||
                  !sameAccount ||
                  cardSimulating ||
                  !!cardSimError ||
                  !cardSimulation ||
                  !!cardDiff?.materialWorsening
                }
                onClick={() => {
                  void continueBridge();
                }}
              >
                {checking
                  ? "Confirming in your wallet..."
                  : cardSimulating
                    ? "Estimating simulation..."
                    : cardSimError
                      ? "Approval blocked"
                      : message("approveBridge")}
              </button>
            </>
          }
        >
          <p className={styles.reviewNote}>{message("recoveryExistingUSDC")}</p>
          <ApprovalDetails
            approval={{
              account: checkpoint.account,
              network: TESTNET.networkPassphrase,
              operation: "bridge",
              ...(reviewedAt ? { reviewedAt } : {}),
            }}
            amounts={buildBridgeApprovalAmounts({
              bridge: review,
              simulation: cardSimulation,
              message,
            })}
            quote={review}
          />
          <QuoteDetails quote={review} simulation={cardSimulation} />
          {cardDiff && (
            <section className={styles.quoteDiff} aria-label="Refreshed quote comparison">
              <QuoteDiffDetails diff={cardDiff} />
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setCardDiff(null);
                  void check();
                }}
              >
                Check refreshed quote
              </button>
            </section>
          )}
          <WalletReturnNotice notice={wallet.walletReturn} onDismiss={wallet.clearWalletReturn} />
          <p className={styles.address}>
            Recipient: <bdi dir="ltr">{checkpoint.recipient}</bdi>
          </p>
          {cardSimulation && (
            <p className={styles.address}>
              Operation: bridge_out_with_gas ({" "}
              <bdi dir="ltr">{amountLabel(cardSimulation.totalFee, 7, "XLM", translations)}</bdi>{" "}
              total envelope fee)
            </p>
          )}
          {cardSimError && (
            <p role="alert" className={styles.error}>
              Simulation failed: {cardSimError}. Approval blocked.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </ReviewDialog>
      )}
    </Dialog>
  );
}

export function Bridge() {
  const message = useMessages();
  const translations = useTranslations();
  const runtime = useRuntimeCapabilities();
  const wallet = useStellarWallet();
  const checkpoint = useTransferCheckpoint();
  const checkpointInspection = useCheckpointRecordInspection();
  const [openedRecovery, setOpenedRecovery] = useState<string | null>(null);
  const recoveryKey = checkpoint ? recoveryDialogKey(checkpoint) : null;
  const recoveryOpen = recoveryKey !== null && openedRecovery === recoveryKey;
  useEffect(() => {
    if (!recoveryKey) return;
    let frame: number;
    const openFromRecover = () => {
      if (window.location.hash !== "#pending-recovery") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (window.location.hash !== "#pending-recovery") return;
        const { pathname, search } = window.location;
        window.history.replaceState(window.history.state, "", `${pathname}${search}`);
        setOpenedRecovery(recoveryKey);
      });
    };
    openFromRecover();
    window.addEventListener("hashchange", openFromRecover);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", openFromRecover);
    };
  }, [recoveryKey]);
  const checkpointStorageError = useCheckpointStorageError();
  const [source, setSource] = useState<SourceAsset>(USDC);
  const [destination, setDestination] = useState<DestinationKey>("sepolia");
  const [route, setRoute] = useState<BridgeRoute>(1);
  const [routeSignal, setRouteSignal] = useState(0);
  const runtimeReady =
    runtime.deploymentReady && runtimeSigningAvailable(runtime.capabilities, route);
  const [amount, setAmount] = useState("");
  const amountInput = useRef<HTMLInputElement>(null);
  const amountSelection = useRef<{
    value: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | null>(null);
  const [showAmountShortcuts, setShowAmountShortcuts] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [picker, setPicker] = useState<"source" | "destination" | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewApproval, setReviewApproval] = useState<WalletApprovalProvenance | null>(null);
  const [quoteDiff, setQuoteDiff] = useState<QuoteDiff | null>(null);
  const [refresh, setRefresh] = useState(0);
  const refreshGate = useRef<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [quoteVersion, setQuoteVersion] = useState(0);
  const [feeCooldown, setFeeCooldown] = useState<{ key: string; until: number } | null>(null);
  const [feeClock, setFeeClock] = useState(() => Date.now());
  useEffect(() => {
    if (!feeCooldown) return;
    const update = () => {
      setFeeClock(Date.now());
    };
    update();
    const timer = window.setInterval(() => {
      update();
      if (Date.now() >= feeCooldown.until) window.clearInterval(timer);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [feeCooldown]);
  const [laneState, setLaneState] = useState<{
    key: string;
    value: LaneState | null;
    error: string | null;
  } | null>(null);
  const [quoted, setQuoted] = useState<{
    key: string;
    value: TradeQuote | null;
    error: string | null;
    diagnostic: FlowLimitDiagnostic | null;
  } | null>(null);
  useLayoutEffect(() => {
    const selection = amountSelection.current;
    if (!selection) return;
    amountSelection.current = null;
    const input = amountInput.current;
    if (input && document.activeElement === input && input.value === selection.value)
      input.setSelectionRange(selection.start, selection.end, selection.direction);
  }, [quoted]);
  const [accounts, setAccounts] = useState<{
    account: string;
    assets: SourceAsset[];
    error: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<TransactionPhase | null>(null);
  const [step, setStep] = useState<"conversion" | "bridge">("bridge");
  const [result, setResult] = useState<TransactionResult | null>(null);
  const quoteGeneration = useRef(new AsyncGeneration());
  const [error, setError] = useState<string | null>(null);
  const [simulatedState, setSimulatedState] = useState<{
    key: string;
    value: SimulatedOperation | null;
    error: string | null;
  } | null>(null);
  const [reviewed, setReviewed] = useState<{
    key: string;
    quote: TradeQuote;
    intent: ReviewedIntentSnapshot;
    addTrustline: boolean;
    simulation: SimulatedOperation | null;
    representationAcknowledged: boolean;
  } | null>(null);
  const [reserve, setReserve] = useState<TrustlineReservePreview | null>(null);
  const [reserveError, setReserveError] = useState<string | null>(null);
  const reviewAction = useRef<HTMLButtonElement>(null);
  const approvalFocusPending = useRef(false);
  useEffect(() => {
    if (busy || !approvalFocusPending.current || checkpoint) return;
    approvalFocusPending.current = false;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !active.matches(":disabled")
      )
        return;
      if (reviewAction.current && !reviewAction.current.disabled) reviewAction.current.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [busy, checkpoint, error]);
  const laneKey = `${destination}:${route}:${refresh}`;
  const laneRefreshing = useVisibilityPoll(
    async (signal) => {
      if (refreshGate.current !== null) refreshGate.current = laneKey;
      try {
        const value = await readLane(destination, route);
        if (!signal.aborted) setLaneState({ key: laneKey, value, error: null });
      } catch (cause) {
        if (!signal.aborted)
          setLaneState({ key: laneKey, value: null, error: errorMessage(cause) });
      } finally {
        if (!signal.aborted && refreshGate.current === laneKey) {
          refreshGate.current = null;
          setRefreshing(false);
        }
      }
    },
    30_000,
    60_000,
    laneKey,
    0,
  );
  const lane = laneState?.key === laneKey ? laneState.value : null;
  const laneError = laneState?.key === laneKey ? laneState.error : null;
  const quoteKey = `${TESTNET_CONFIGURATION_FINGERPRINT}:${laneKey}:${source.id}:${amount}:${quoteVersion}`;
  const quote =
    quoted?.key === quoteKey && lane?.available && !laneRefreshing ? quoted.value : null;
  const quoteError = quoted?.key === quoteKey ? quoted.error : null;
  const quoteDiagnostic = quoted?.key === quoteKey ? quoted.diagnostic : null;
  const retryFeeSeconds =
    feeCooldown?.key === quoteKey
      ? Math.max(0, Math.ceil((feeCooldown.until - feeClock) / 1000))
      : 0;
  const simKey = `${quoteKey}:${wallet.address}:${recipient}:${quote?.bridge.observedAt ?? ""}`;
  const simulation = simulatedState?.key === simKey ? simulatedState.value : null;
  const simulationError = simulatedState?.key === simKey ? simulatedState.error : null;
  const balances = accounts?.account === wallet.address ? accounts.assets : [];
  const walletAsset = balances.find((asset) => asset.id === source.id);
  const activeSource: SourceAsset = useMemo(
    () => (walletAsset ? { ...source, ...walletAsset } : source),
    [source, walletAsset],
  );
  const sourceBalance =
    accounts?.account === wallet.address && !accounts.error
      ? (walletAsset?.balance ?? "0")
      : undefined;
  const liveReview = useRef({
    account: wallet.address,
    recipient,
    amount,
    sourceId: source.id,
    sourceCode: source.code,
    sourceIssuer: source.issuer,
    destination,
    route,
  });
  useLayoutEffect(() => {
    liveReview.current = {
      account: wallet.address,
      recipient,
      amount,
      sourceId: source.id,
      sourceCode: source.code,
      sourceIssuer: source.issuer,
      destination,
      route,
    };
  }, [
    wallet.address,
    recipient,
    amount,
    source.id,
    source.code,
    source.issuer,
    destination,
    route,
  ]);
  // A network change detected mid-review must invalidate the reviewed quote immediately.
  // The user switched their wallet to a different network while the review dialog was open:
  // the transaction envelope they would sign is now for the wrong network, so we must close
  // the review and surface the mismatch error. Never auto-resubmit or preserve a stale review.
  useEffect(() => {
    if (!wallet.networkMismatch) return;
    if (!reviewing && !reviewed) return;
    queueMicrotask(() => {
      setReviewing(false);
      setReviewed(null);
      setReviewApproval(null);
      setError(wallet.networkMismatch);
    });
  }, [wallet.networkMismatch, reviewing, reviewed]);
  const spendableStr =
    accounts?.account === wallet.address && !accounts.error && walletAsset
      ? spendableBalance(walletAsset)
      : sourceBalance;
  const spendableUnits = spendableStr !== undefined ? parseUnits(spendableStr, 7) : undefined;
  const xlmAsset = balances.find((asset) => asset.id === "native");
  const xlmSpendable = xlmAsset?.available !== undefined ? parseUnits(xlmAsset.available, 7) : 0n;
  // Conservative maximum: for USDC source requires a live quote with relay pricing;
  // for non-USDC source the spendable asset balance is the binding spending cap.
  const isUsdcSource = isCanonicalUsdc(source);
  const trustlineOk = activeSource.trustline === "present" || activeSource.trustline === "native";
  const conservativeMax: bigint | null = isUsdcSource
    ? quote !== null && lane !== null
      ? planMaxUsdcAmount({
          route,
          usdcSpendable: spendableUnits ?? 0n,
          xlmSpendable,
          flowAvailable: quote.bridge.flowAvailable,
          estimatedRelayGas: quote.bridge.estimatedRelayGas ?? quote.bridge.relayGas,
        })
      : null
    : source.id === "native"
      ? null
      : planMaxSourceAmount({
          spendableSourceUnits: spendableUnits ?? 0n,
          trustlineOk,
        });

  const locked = busy || checkpoint !== null || checkpointStorageError !== null;
  const draftState = useMemo<UnsignedBridgeDraft>(
    () => ({
      amount,
      recipient,
      reviewing,
      reviewed: reviewed !== null,
      quoteDiff: quoteDiff !== null,
      simulated: simulatedState !== null,
    }),
    [amount, recipient, reviewing, reviewed, quoteDiff, simulatedState],
  );
  const unsignedDraftPresent = hasUnsignedBridgeDraft(draftState);
  const canResetDraft = canResetUnsignedBridgeDraft(draftState, busy, checkpoint !== null);
  const quickAmountBase =
    !locked && wallet.address && walletAsset && trustlineOk
      ? source.id === XLM.id
        ? xlmSpendable -
          XLM_MINIMUM_RESERVE -
          (quote?.bridge.route === 1 ? quote.bridge.relayGas : 0n)
        : (conservativeMax ?? spendableUnits ?? 0n)
      : 0n;
  // Keep shortcut labels and values bound to the selected issuer-qualified asset.
  // A balance left over from another selection must never power the visible controls.
  const quickAmountContext = createBalanceShortcutContext(
    source,
    walletAsset?.id ?? null,
    quickAmountBase,
  );
  const quickAmountsOpen = showAmountShortcuts && quickAmountContext !== null;
  const amountValidation = validateAmount(amount, translations);
  let recipientError: string | null = null;
  if (recipient.trim()) {
    try {
      validateRecipient(recipient, destination);
    } catch (cause) {
      recipientError = errorMessage(cause);
    }
  }
  const recipientReady = recipient.trim() !== "" && recipientError === null;
  const valid = amountValidation.valid && recipientReady;
  const recipientHint = amountValidation.valid && !recipient.trim() && !locked;
  const recipientExample = shouldShowRecipientExample(recipient, locked);
  const fetching =
    runtimeReady &&
    amountValidation.valid &&
    !locked &&
    !laneError &&
    (!lane || (lane.available && (laneRefreshing || quoted?.key !== quoteKey)));
  const simulating =
    runtimeReady &&
    valid &&
    !!wallet.address &&
    !!quote &&
    !quote.conversion &&
    !locked &&
    simulatedState?.key !== simKey;
  const chain = destinationFor(destination);
  const capabilityKey = routeCapabilityKey(destination, route);
  const capabilityState = routeCapabilityState(runtime.capabilities, route);
  const capabilityTracker = useRef<RouteCapabilityTracker | null>(null);
  const [capabilityChange, setCapabilityChange] = useState<{
    key: string;
    change: RouteCapabilityChange;
  } | null>(null);
  useEffect(() => {
    const next = nextRouteCapabilityChange(
      capabilityTracker.current,
      capabilityKey,
      capabilityState,
    );
    capabilityTracker.current = next.tracker;
    setCapabilityChange(next.change ? { key: capabilityKey, change: next.change } : null);
  }, [capabilityKey, capabilityState]);
  const capabilityChangeForRoute =
    capabilityChange?.key === capabilityKey && capabilityChange.change.current === capabilityState
      ? capabilityChange.change
      : null;
  const routeAvailability = routeAvailabilityExplanation({
    destinationName: chain.name,
    route,
    state: capabilityState,
    change: capabilityChangeForRoute,
  });
  const waitController = useRef<AbortController | null>(null);
  const waitGeneration = useRef(0);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  useEffect(() => {
    const generation = waitGeneration;
    return () => {
      ++generation.current;
      waitController.current?.abort();
    };
  }, [wallet.address]);
  const applyBridgeDraft = useCallback((search: string) => {
    const parsed = parseBridgeFormParams(search);
    if (!parsed) return;
    setSource(parsed.source);
    setDestination(parsed.destination);
    setRoute(parsed.route);
    setAmount(parsed.amount);
    setRecipient(parsed.recipient);
    setError(null);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      applyBridgeDraft(searchString ? `?${searchString}` : "");
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [applyBridgeDraft, searchString]);
  useEffect(() => {
    const onWalletDraft = (event: Event) => {
      const detail = (event as CustomEvent<{ assetId?: unknown } | null>).detail;
      if (!detail || typeof detail.assetId !== "string") return;
      applyBridgeDraft(`?s=${encodeURIComponent(detail.assetId)}`);
    };
    window.addEventListener(WALLET_BRIDGE_DRAFT_EVENT, onWalletDraft);
    return () => {
      window.removeEventListener(WALLET_BRIDGE_DRAFT_EVENT, onWalletDraft);
    };
  }, [applyBridgeDraft]);
  const shareConfiguration = async () => {
    const params = new URLSearchParams({
      a: amountValidation.valid ? amountValidation.normalized : amount,
      r: recipient,
      d: destination,
      t: String(route),
      s: source.id,
    });
    if (!parseBridgeFormParams(`?${params}`)) {
      setShareStatus("Enter a valid amount and recipient on a supported route before sharing.");
      return;
    }
    const url = new URL("/", window.location.origin);
    url.search = params.toString();
    try {
      await navigator.clipboard.writeText(url.toString());
      setShareStatus(
        "Transfer configuration link copied. Opening it requires fresh quotes and wallet approval.",
      );
    } catch {
      setShareStatus(
        "Clipboard access is unavailable. Try sharing again after allowing clipboard access.",
      );
    }
  };

  const clearReview = useCallback(() => {
    setReviewing(false);
    setReviewApproval(null);
    setReviewed(null);
    setQuoteDiff(null);
  }, []);
  const invalidateQuote = useCallback(() => {
    setQuoteVersion((version) => version + 1);
    setQuoted(null);
    clearReview();
  }, [clearReview]);
  const preserveAmountSelection = useCallback(() => {
    const input = amountInput.current;
    if (!input || document.activeElement !== input || input.selectionStart === null) return;
    amountSelection.current = {
      value: input.value,
      start: input.selectionStart,
      end: input.selectionEnd ?? input.selectionStart,
      direction: input.selectionDirection ?? "none",
    };
  }, []);
  const resetDraft = useCallback(() => {
    if (!canResetDraft) return;
    const cleared = resetUnsignedBridgeDraft(draftState);
    setAmount(cleared.amount);
    setRecipient(cleared.recipient);
    setReviewing(cleared.reviewing);
    setReviewApproval(null);
    setReviewed(null);
    setQuoteDiff(null);
    setSimulatedState(null);
    setError(null);
    setShareStatus(null);
    setShowAmountShortcuts(false);
    invalidateQuote();
    requestAnimationFrame(() => document.getElementById("send-amount")?.focus());
  }, [canResetDraft, draftState, invalidateQuote]);

  useEffect(() => {
    if (!runtime.deploymentUpdateAvailable) return;
    const frame = requestAnimationFrame(invalidateQuote);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [runtime.deploymentUpdateAvailable, invalidateQuote]);

  useEffect(() => {
    if (!wallet.address) return;
    const account = wallet.address;
    const controller = new AbortController();
    void Promise.all([
      accountAssets(account, controller.signal),
      accountTrustlineReserve(account, controller.signal),
    ])
      .then(([assets, nextReserve]) => {
        if (!controller.signal.aborted) {
          setAccounts({ account, assets, error: null });
          setReserve(nextReserve);
          setReserveError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setAccounts({ account, assets: [], error: errorMessage(cause) });
          setReserve(null);
          setReserveError(errorMessage(cause));
        }
      });
    return () => {
      controller.abort();
    };
  }, [wallet.address, result, refresh]);
  useEffect(() => {
    if (!runtimeReady || !amountValidation.valid || !lane?.available || locked || reviewing) return;
    const generation = quoteGeneration.current.next();
    let active = true;
    const timer = setTimeout(() => {
      void quoteTrade(destination, activeSource, amountValidation.normalized, route)
        .then((value) => {
          if (active && quoteGeneration.current.isCurrent(generation)) {
            preserveAmountSelection();
            setFeeCooldown(null);
            setQuoted({ key: quoteKey, value, error: null, diagnostic: null });
          }
        })
        .catch((cause: unknown) => {
          if (active && quoteGeneration.current.isCurrent(generation)) {
            preserveAmountSelection();
            if (cause instanceof FeeUnavailableError)
              setFeeCooldown({ key: quoteKey, until: Date.now() + cause.retryAfterSeconds * 1000 });
            setQuoted({
              key: quoteKey,
              value: null,
              error: errorMessage(cause),
              diagnostic: cause instanceof TransferLimitError ? cause.diagnostic : null,
            });
          }
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    runtimeReady,
    amountValidation.valid,
    lane,
    locked,
    reviewing,
    destination,
    activeSource,
    amount,
    route,
    quoteKey,
    preserveAmountSelection,
  ]);
  useEffect(() => {
    const sender = wallet.address;
    // Conversion funds the later bridge. Simulate that bridge only after conversion confirms.
    if (!runtimeReady || !valid || !quote || quote.conversion || !sender || locked) return;
    let active = true;
    const timer = setTimeout(() => {
      void simulateBridgeOut(sender, quote.bridge, recipient)
        .then((sim) => {
          if (active) setSimulatedState({ key: simKey, value: sim, error: null });
        })
        .catch((cause: unknown) => {
          if (active) setSimulatedState({ key: simKey, value: null, error: errorMessage(cause) });
        });
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runtimeReady, valid, quote, wallet.address, locked, recipient, simKey]);

  const submit = async () => {
    if (!runtimeReady) {
      setError(message("runtimeUnknown"));
      return;
    }
    if (
      !reviewed ||
      !reviewed.representationAcknowledged ||
      !wallet.address ||
      !amountValidation.valid ||
      busy ||
      checkpoint ||
      reviewedReserveInsufficient ||
      (!!reviewed.quote.conversion && !reserve)
    )
      return;
    // Block signing if the wallet's network disagrees with Stellar Testnet. This can happen when
    // the user switches their wallet to mainnet between the review and the sign tap. The review
    // is stale for the wrong network; never auto-resubmit or forward it to the wallet.
    if (wallet.networkMismatch) {
      setReviewing(false);
      setReviewApproval(null);
      setReviewed(null);
      setError(wallet.networkMismatch);
      return;
    }
    if (reviewApproval?.account !== wallet.address) {
      setReviewing(false);
      setReviewApproval(null);
      setReviewed(null);
      setError(message("walletChanged"));
      return;
    }
    let intentMatches = false;
    try {
      intentMatches = reviewedIntentMatches(
        reviewed.intent,
        makeReviewedIntent(
          wallet.address,
          source,
          recipient,
          reviewed.quote.bridge,
          amountValidation.units,
          reviewed.quote.conversion?.sourceMax ?? null,
          reviewed.quote.conversion ? "conversion" : "bridge",
          destination,
          route,
        ),
      );
    } catch {
      intentMatches = false;
    }
    if (reviewed.key !== quoteKey || !intentMatches) {
      setReviewing(false);
      setReviewed(null);
      setReviewApproval(null);
      const current = liveReview.current;
      setError(
        approvalInputChangeSummary(
          {
            recipient: reviewed.intent.recipient,
            amount: formatUnits(reviewed.intent.amount, 7),
          },
          { recipient: current.recipient, amount: current.amount },
        ) ?? "The reviewed transfer intent changed. Review the updated path before signing.",
      );
      return;
    }
    const reviewedQuote = reviewed.quote;
    const requiredXlm =
      (reviewedQuote.source.id === XLM.id ? reviewedQuote.sourceAmount : 0n) +
      (reviewedQuote.bridge.route === 1 ? reviewedQuote.bridge.relayGas : 0n);
    const nativeStatus = xlmShortfall(
      balances.find((asset) => asset.id === XLM.id),
      requiredXlm,
    );
    if (nativeStatus !== "ok") {
      setReviewing(false);
      setReviewed(null);
      setReviewApproval(null);
      setError(
        nativeStatus === "unknown"
          ? "Stellar reserve and fee parameters could not be confirmed. Refresh and try again."
          : "Your spendable XLM no longer covers this transfer plus its reserve.",
      );
      return;
    }
    try {
      assertCheckpointStorage();
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    setReviewing(false);
    const controller = new AbortController();
    waitController.current?.abort();
    waitController.current = controller;
    const generation = ++waitGeneration.current;
    approvalFocusPending.current = true;
    setBusy(true);
    setError(null);
    setResult(null);
    setPhase("preparing");
    const sender = wallet.address;
    const initialRecipient = recipient;
    const initialAmount = amount;
    const initialSourceId = source.id;
    const initialDestination = destination;
    const initialRoute = route;
    let ownership: Awaited<ReturnType<typeof acquireOperationOwnership>>;
    try {
      ownership = await acquireOperationOwnership({
        account: sender,
        recipient: validateRecipient(recipient, destination),
        destination,
        route,
        bridgeAmount: String(reviewedQuote.bridge.requestedAmount),
        stage: reviewedQuote.conversion ? "conversion" : "bridge",
      });
      if (controller.signal.aborted || generation !== waitGeneration.current) {
        ownership.release();
        setBusy(false);
        setPhase(null);
        return;
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
      setPhase(null);
      return;
    }
    const isSuperseded = () => {
      const currentOwner = getOperationOwnership();
      if (currentOwner?.id !== ownership.id) return true;
      const current = liveReview.current;
      const currentAmount = validateAmount(current.amount);
      if (
        current.recipient !== initialRecipient ||
        current.amount !== initialAmount ||
        !currentAmount.valid ||
        current.sourceId !== initialSourceId ||
        current.destination !== initialDestination ||
        current.route !== initialRoute
      )
        return true;
      if (!current.account) return true;
      try {
        return !reviewedIntentMatches(
          reviewed.intent,
          makeReviewedIntent(
            current.account,
            {
              id: current.sourceId,
              code: current.sourceCode,
              issuer: current.sourceIssuer,
            },
            current.recipient,
            reviewedQuote.bridge,
            currentAmount.units,
            reviewedQuote.conversion?.sourceMax ?? null,
            reviewedQuote.conversion ? "conversion" : "bridge",
            current.destination,
            current.route,
          ),
        );
      } catch {
        return true;
      }
    };
    let converted: TransferCheckpoint | null = null;
    const pending = (stage: "conversion" | "bridge", hash: string): TransferCheckpoint => ({
      router: TESTNET.router,
      token: TESTNET.token,
      account: sender,
      recipient: validateRecipient(recipient, destination),
      destination,
      route,
      bridgeAmount: String(reviewedQuote.bridge.requestedAmount),
      stage,
      txHash: hash,
      source: {
        id: reviewedQuote.source.id,
        code: reviewedQuote.source.code,
        issuer: reviewedQuote.source.issuer,
      },
    });
    const conversionReconcile: SubmissionReconciliation = {
      expectedAccount: sender,
      reviewedIntent: reviewed.intent,
      getCurrentAccount: () => liveReview.current.account ?? null,
      isSuperseded,
      onSigned: async (hash) => {
        const saved = await commitCheckpoint(pending("conversion", hash));
        if (saved) setOpenedRecovery(recoveryDialogKey(saved));
      },
      onAccountSwitch: async (hash) => {
        const saved = await commitCheckpoint(pending("conversion", hash));
        if (saved) setOpenedRecovery(recoveryDialogKey(saved));
      },
    };
    const bridgeReconcile: SubmissionReconciliation = {
      expectedAccount: sender,
      reviewedIntent: reviewed.intent,
      getCurrentAccount: () => liveReview.current.account ?? null,
      isSuperseded,
      onSigned: async (hash) => {
        const saved = await commitCheckpoint(pending("bridge", hash));
        if (saved) {
          setOpenedRecovery(recoveryDialogKey(saved));
          await rememberLocalTransfer({ checkpoint: saved, sourceStatus: "unknown" });
        }
      },
      onAccountSwitch: async (hash) => {
        const saved = await commitCheckpoint(pending("bridge", hash));
        if (saved) {
          setOpenedRecovery(recoveryDialogKey(saved));
          await rememberLocalTransfer({ checkpoint: saved, sourceStatus: "unknown" });
        }
      },
    };
    try {
      if (reviewedQuote.conversion) {
        setStep("conversion");
        const swap = await submitConversion(
          wallet.address,
          reviewedQuote.conversion,
          (xdr, opts) => wallet.signTransaction(xdr, { ...opts, operation: "conversion" }),
          (next) => {
            setPhase(next);
          },
          { ...reviewApproval, operation: "conversion" },
          conversionReconcile,
          controller.signal,
        );
        if (generation !== waitGeneration.current) return;
        if (swap.status !== "confirmed") {
          setResult(swap);
          if (swap.status === "failed")
            setError("The conversion failed. No bridge transaction was submitted.");
          return;
        }
        converted = pending("conversion", swap.txHash);
        await commitCheckpoint(converted);
        setResult(swap);
        return;
      }
      setStep("bridge");
      setPhase("preparing");
      const submitted = await submitBridgeOut(
        wallet.address,
        reviewedQuote.bridge,
        recipient,
        (xdr, opts) => wallet.signTransaction(xdr, { ...opts, operation: "bridge" }),
        (next, hash) => {
          setPhase(next);
          if (hash) {
            setResult({ status: "pending", txHash: hash });
          }
        },
        { ...reviewApproval, operation: "bridge" },
        bridgeReconcile,
        reviewed.simulation ?? undefined,
        controller.signal,
        (diff) => {
          if (generation === waitGeneration.current) setQuoteDiff(diff);
        },
      );
      if (generation !== waitGeneration.current) return;
      const saved = getTransferCheckpoint();
      if (saved && (submitted.status === "confirmed" || submitted.status === "failed"))
        await rememberLocalTransfer({ checkpoint: saved, sourceStatus: submitted.status });
      setResult(submitted);
    } catch (cause) {
      if (cause instanceof QuoteChangedError) {
        setQuoteDiff(cause.diff);
        setError(null);
      } else {
        const message = errorMessage(cause);

        setError(message);
      }
    } finally {
      ownership.release();
      setBusy(false);
      setPhase(null);
    }
  };
  const reset = async (dismiss = false) => {
    if (!checkpoint) return;
    if (dismiss) await dismissCheckpoint(checkpoint);
    else await commitCheckpoint(null, checkpoint);
    setOpenedRecovery(null);
    setResult(null);
    setError(null);
    clearReview();
    setAmount("");
    setSimulatedState(null);
    setRefresh((value) => value + 1);
    requestAnimationFrame(() => document.getElementById("send-amount")?.focus());
  };
  const insufficient = quote && spendableUnits !== undefined && spendableUnits < quote.sourceAmount;
  // Exceeds route liquidity even when the wallet balance is sufficient.
  const exceedsFlow =
    !insufficient &&
    quote !== null &&
    conservativeMax !== null &&
    quote.sourceAmount > conservativeMax &&
    isUsdcSource;
  // The sender's XLM must cover any amount drawn directly from it (when XLM is the source) plus
  // the live relay gas budget Axelar ITS bridging already quotes, on top of its own live reserve.
  const xlmRequired = quote
    ? (source.id === XLM.id ? quote.sourceAmount : 0n) +
      (quote.bridge.route === 1 ? quote.bridge.relayGas : 0n)
    : 0n;
  const xlmStatus = quote ? xlmShortfall(xlmAsset, xlmRequired) : "ok";

  const needsTrustline = !balances.some((asset) => asset.id === USDC.id);
  // The reserve a new trustline locks, and the network fee and (for an XLM source) the amount
  // the conversion itself spends, all come out of the same XLM balance. Fold them together here
  // so the review screen discloses the one number that actually decides whether signing is safe,
  // not just the trustline reserve in isolation.
  const reserveImpact =
    quote?.conversion && reserve
      ? trustlineReserveImpact(reserve, quote.conversion, needsTrustline)
      : null;
  const trustlineReserveInsufficient =
    !!quote?.conversion && !!reserveImpact && reserveImpact.projectedSpendable < 0n;
  const trustlineReserveUnknown = !!quote?.conversion && reserve === null;
  // The review dialog shows a frozen snapshot (`reviewed`), which can lag the live `quote` while
  // the dialog stays open, so its disclosure is computed from that same snapshot rather than from
  // whatever is live, keeping the number on screen identical to what is about to be signed.
  const reviewedImpact =
    reviewed?.quote.conversion && reserve
      ? trustlineReserveImpact(reserve, reviewed.quote.conversion, reviewed.addTrustline)
      : null;
  const reviewedReserveInsufficient = !!reviewedImpact && reviewedImpact.projectedSpendable < 0n;
  const amountFieldError =
    amount.trim() && !amountValidation.valid
      ? amountValidation.message
      : insufficient
        ? `The amount exceeds your spendable ${source.code} balance.`
        : exceedsFlow
          ? `Maximum bridgeable: ${formatUnits(conservativeMax, 7)} USDC.`
          : null;
  const feeCapability = runtime.capabilities.routes[route === 0 ? "cctp" : "relay"];
  const reviewBlocked =
    !valid ||
    !!amountFieldError ||
    !runtimeReady ||
    !quote ||
    (!quote.conversion && !simulation) ||
    locked ||
    xlmStatus !== "ok" ||
    sourceBalance === undefined ||
    activeSource.trustline === "frozen" ||
    activeSource.trustline === "unauthorized" ||
    trustlineReserveUnknown ||
    trustlineReserveInsufficient ||
    !wallet.isReady;
  const actionHelp =
    checkpoint || !amountValidation.valid || amountFieldError
      ? ""
      : !runtimeReady
        ? !runtime.deploymentReady || feeCapability === "checking"
          ? "Checking bridge availability…"
          : "Live fees are unavailable for this route."
        : !recipientReady || fetching
          ? ""
          : simulating
            ? "Wait while the current transaction simulation is checked."
            : busy
              ? "An approval or source transaction check is already in progress."
              : !wallet.address
                ? "Connect your Stellar wallet to review this transfer."
                : laneError || (lane && !lane.available)
                  ? (lane?.reason ?? "Network verification is unavailable. Refresh to try again.")
                  : quoteError
                    ? "The route or fee read failed. Refresh to retry before reviewing."
                    : simulationError
                      ? "The transaction check failed. Refresh to retry before reviewing."
                      : sourceBalance === undefined
                        ? "Your current source balance has not been confirmed. Refresh to retry."
                        : !trustlineOk
                          ? "This source asset is not authorized for spending. Choose an available asset."
                          : xlmStatus !== "ok" ||
                              trustlineReserveUnknown ||
                              trustlineReserveInsufficient
                            ? "The account reserve and network fee checks must pass before reviewing."
                            : !quote || (!quote.conversion && !simulation)
                              ? "Wait for the current route and transaction checks to finish."
                              : "";

  return (
    <>
      {checkpoint && recoveryOpen && (
        <PendingTransferDialog
          key={JSON.stringify([checkpoint, wallet.address])}
          checkpoint={checkpoint}
          busy={busy}
          sourceResult={result}
          onStopWaiting={
            busy && phase === "pending" ? () => waitController.current?.abort() : undefined
          }
          onAdvance={(saved) => {
            setOpenedRecovery(recoveryDialogKey(saved));
          }}
          onReset={reset}
        />
      )}
      <section
        className={`${styles.panel} ${styles.transferPanel}`}
        aria-labelledby="bridge-heading"
      >
        <div className={styles.heading}>
          <div>
            <h2 id="bridge-heading">Bridge assets</h2>
          </div>
          <button
            type="button"
            className={styles.refresh}
            aria-label="Refresh quote and networks"
            title="Refresh quote and networks"
            aria-describedby="bridge-action-help"
            aria-busy={refreshing}
            disabled={locked || refreshing || fetching || simulating}
            onClick={() => {
              if (locked || refreshGate.current || fetching || simulating) return;
              refreshGate.current = `${destination}:${route}:${refresh + 1}`;
              setRefreshing(true);
              setRefresh((value) => value + 1);
              invalidateQuote();
            }}
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
        </div>
        <div
          className={`${styles.assetPanel} ${styles.sendPanel}`}
          data-invalid={amountFieldError ? "true" : undefined}
          data-quick-amounts={quickAmountsOpen ? "open" : undefined}
          onPointerLeave={(event) => {
            if (
              event.pointerType === "mouse" &&
              !document.activeElement?.closest("#source-amount-shortcuts")
            )
              setShowAmountShortcuts(false);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setShowAmountShortcuts(false);
          }}
        >
          <div className={styles.fieldHeading}>
            <label htmlFor="send-amount">Send</label>
            <span className={styles.sourceNetwork}>
              <span className={styles.chainDot} />
              Stellar Testnet
            </span>
          </div>
          <div className={styles.amountRow}>
            <input
              id="send-amount"
              ref={amountInput}
              dir="ltr"
              aria-label="Amount to send"
              aria-describedby={amountFieldError ? "send-amount-error" : undefined}
              aria-invalid={!!amountFieldError}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              placeholder="0.00"
              disabled={locked}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text/plain");
                event.preventDefault();
                const normalized = normalizePastedAmount(pasted);
                if (normalized === null) {
                  setError(
                    "Paste one amount only. Embedded line breaks and multiple values are not accepted.",
                  );
                  return;
                }
                setAmount(normalized);
                invalidateQuote();
                setError(null);
              }}
              onChange={(event) => {
                setAmount(event.target.value);
                invalidateQuote();
                setError(null);
              }}
            />
            <div className={styles.sourceToken}>
              <button
                type="button"
                className={styles.tokenSelector}
                aria-label="Choose source token"
                aria-describedby={sourceBalance !== undefined ? "source-token-balance" : undefined}
                disabled={locked}
                onClick={() => {
                  setShowAmountShortcuts(false);
                  setPicker("source");
                }}
              >
                <AssetIcon code={source.code} />
                <span>{source.code}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {sourceBalance !== undefined && quickAmountContext !== null ? (
                <>
                  <button
                    type="button"
                    className={`${styles.tokenBalance} ${styles.balanceTrigger}`}
                    aria-label={quickAmountContext.triggerLabel}
                    aria-describedby="source-token-balance"
                    aria-expanded={quickAmountsOpen}
                    aria-controls="source-amount-shortcuts"
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") setShowAmountShortcuts(true);
                    }}
                    onClick={() => {
                      setShowAmountShortcuts((visible) => !visible);
                    }}
                  >
                    <span id="source-token-balance">
                      {sourceBalance} {source.code}
                    </span>
                    <Wallet size={12} aria-hidden="true" />
                  </button>
                  <div
                    key={`${quickAmountContext.assetId}:${quickAmountContext.spendableUnits}`}
                    id="source-amount-shortcuts"
                    className={styles.amountShortcuts}
                    role="group"
                    aria-label={quickAmountContext.groupLabel}
                    data-asset-id={quickAmountContext.assetId}
                    data-spendable-basis={quickAmountContext.spendableUnits.toString()}
                    hidden={!quickAmountsOpen}
                  >
                    {amountShortcuts.map((percentage) => {
                      const units = (quickAmountContext.spendableUnits * BigInt(percentage)) / 100n;
                      return (
                        <button
                          type="button"
                          key={percentage}
                          disabled={units === 0n}
                          aria-label={balanceShortcutLabel(quickAmountContext, percentage)}
                          onClick={() => {
                            if (liveReview.current.sourceId !== quickAmountContext.assetId) return;
                            setAmount(formatUnits(units, 7));
                            setShowAmountShortcuts(false);
                            invalidateQuote();
                            setError(null);
                            document.getElementById("send-amount")?.focus();
                          }}
                        >
                          {percentage === 100 ? "Max" : `${percentage}%`}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                sourceBalance !== undefined && (
                  <span id="source-token-balance" className={styles.tokenBalance}>
                    {sourceBalance} {source.code}
                  </span>
                )
              )}
            </div>
          </div>
          <span id="send-amount-error" className="visuallyHidden" aria-live="polite">
            {amountFieldError}
          </span>
        </div>
        <div className={styles.connector} aria-hidden="true">
          {routeSignal > 0 && (
            <span key={routeSignal} className={styles.routeSignal} data-route-signal />
          )}
          <ArrowDown size={18} />
        </div>
        <div className={`${styles.assetPanel} ${styles.receivePanel}`}>
          <div className={styles.fieldHeading}>
            <span>Receive</span>
            <button
              type="button"
              className={styles.networkSelector}
              aria-label="Choose destination network and token"
              disabled={locked}
              onClick={() => {
                setPicker("destination");
              }}
            >
              {chain.name}
              <ChevronDown size={13} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.amountRow}>
            <output aria-label="Minimum received" dir="ltr" className={styles.receiveAmount}>
              {fetching ? (
                <span className={styles.quoteLoading}>
                  <LoaderCircle
                    className={styles.spinner}
                    size={18}
                    aria-hidden="true"
                    data-motion="decorative"
                  />
                  Getting a quote…
                </span>
              ) : runtimeReady && quote ? (
                formatUnits(quote.bridge.destinationAmount, destinationDecimals(route))
              ) : (
                <span className={styles.emptyAmount}>
                  {quoteError || (amountValidation.valid && !runtimeReady)
                    ? message("amountUnavailable")
                    : "-"}
                </span>
              )}
            </output>
            <button
              type="button"
              className={styles.tokenSelector}
              aria-label="Choose receive token and bridge"
              disabled={locked}
              onClick={() => {
                setPicker("destination");
              }}
            >
              <AssetIcon code="USDC" />
              <span>USDC{route === 1 && <small>ITS</small>}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className={styles.recipientField}>
          <label htmlFor="recipient">
            <Wallet size={14} aria-hidden="true" /> Destination wallet
          </label>
          <input
            id="recipient"
            dir="ltr"
            aria-label={`Recipient on ${chain.name}`}
            aria-invalid={!!recipientError}
            aria-describedby={
              [
                recipientError ? "recipient-error" : null,
                recipientHint ? "recipient-next" : null,
                recipientExample ? "recipient-format-example" : null,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            placeholder="0x..."
            value={recipient}
            disabled={locked}
            onChange={(event) => {
              setRecipient(event.target.value);
              setSimulatedState(null);
              clearReview();
              setError(null);
            }}
          />
          <span id="recipient-error" className="visuallyHidden" aria-live="polite">
            {recipientError}
          </span>
          {recipientExample && (
            <div id="recipient-format-example" className={styles.recipientExamples}>
              {RECIPIENT_FORMAT_EXAMPLES.map(({ format, example }) => (
                <p key={format} className={styles.recipientExample}>
                  <span>
                    {format} format example for {chain.name}. Not your wallet:
                  </span>{" "}
                  <code dir="ltr">{example}</code>
                </p>
              ))}
            </div>
          )}
          {recipientHint && (
            <p id="recipient-next" className={styles.reviewNote}>
              Enter a wallet address on {chain.name} to review the transfer.
            </p>
          )}
        </div>
        {!checkpoint && unsignedDraftPresent && (
          <>
            <button
              id="reset-bridge-draft"
              type="button"
              className={styles.secondary}
              aria-describedby="reset-draft-help"
              disabled={busy}
              onClick={resetDraft}
            >
              Reset draft
            </button>
            <p id="reset-draft-help" className="visuallyHidden">
              Clears the amount, recipient and unsigned review draft. Keeps your wallet connection,
              selected network and route, and any saved recovery record.
            </p>
          </>
        )}
        {quote && (
          <details className={styles.routeDetails}>
            <summary>
              <span className={styles.routeIdentity}>
                <ShieldCheck size={16} aria-hidden="true" />
                {quote.conversion && (
                  <>
                    Stellar DEX <ArrowRight size={12} aria-hidden="true" />
                  </>
                )}
                {provider(route)}
              </span>
              <span>
                Fee details <ChevronDown size={13} aria-hidden="true" />
              </span>
            </summary>
            <QuoteDetails
              quote={quote.bridge}
              simulation={simulation}
              simulating={simulating}
              simulationError={simulationError}
            />
            <RouteComparison
              routes={quote.routes}
              selected={route}
              onSelect={(next) => {
                setRoute(next);
                invalidateQuote();
                setError(null);
              }}
            />
            {quote.conversion && <ConversionDetails conversion={quote.conversion} />}
          </details>
        )}
        {checkpointStorageError && (
          <>
            <p role="alert" className={styles.error}>
              {checkpointStorageError}
            </p>
            {checkpointInspection && (
              <details className={styles.support}>
                <summary>Inspect saved recovery record</summary>
                {checkpointInspection.fields.map((field) => (
                  <p className={styles.address} key={field.name}>
                    {field.name}: {field.value}
                  </p>
                ))}
                <pre className={styles.address}>{checkpointInspection.rawPreview}</pre>
              </details>
            )}
          </>
        )}
        {routeAvailability && (
          <p
            id="route-availability-change"
            role="status"
            className={styles.reviewNote}
            data-route-availability={capabilityState}
          >
            {routeAvailability}
          </p>
        )}
        {!error && !wallet.error && !wallet.networkMismatch && quoteError && quoteDiagnostic ? (
          <div role="alert" className={styles.limitDiagnostic}>
            <strong>{quoteDiagnostic.limitLabel}</strong>
            <span>{quoteDiagnostic.summary}</span>
            <span>{quoteDiagnostic.nextStep}</span>
          </div>
        ) : (
          (error ?? wallet.error ?? wallet.networkMismatch ?? quoteError ?? laneError) && (
            <p role="alert" className={styles.error}>
              {error ?? wallet.error ?? wallet.networkMismatch ?? quoteError ?? laneError}
              {quoteError &&
                conversionPathIssue(new Error(quoteError)) === "temporary" &&
                " Refresh and try again."}
            </p>
          )
        )}
        {quoteError && feeCooldown?.key === quoteKey && (
          <button
            type="button"
            className={styles.secondary}
            disabled={locked || retryFeeSeconds > 0}
            onClick={() => {
              setFeeCooldown(null);
              setQuoteVersion((version) => version + 1);
            }}
          >
            {retryFeeSeconds > 0 ? `Retry quote in ${retryFeeSeconds} seconds` : "Retry fee quote"}
          </button>
        )}
        {quoteDiff && (
          <section className={styles.quoteDiff} aria-label="Refreshed quote comparison">
            <QuoteDiffDetails diff={quoteDiff} />
            <button
              type="button"
              className={styles.secondary}
              disabled={busy}
              onClick={() => {
                setQuoteDiff(null);
                invalidateQuote();
              }}
            >
              Refresh quote for review
            </button>
          </section>
        )}
        {xlmStatus === "insufficient" && (
          <p role="alert" className={styles.error}>
            Your spendable XLM will not cover {source.id === XLM.id ? "this amount plus" : ""} the
            required reserve
            {quote?.bridge.route === 1 ? " and the Axelar relay gas budget" : ""}.
          </p>
        )}
        {xlmStatus === "unknown" && (
          <p role="alert" className={styles.error}>
            Stellar reserve and fee parameters for your account could not be confirmed. Refresh to
            try again before sending.
          </p>
        )}
        {quote?.conversion && reserveImpact && (
          <p className={styles.assetNote} role={trustlineReserveInsufficient ? "alert" : "status"}>
            {reserveImpact.addsTrustline
              ? `Signing also opens your USDC trustline, locking ${formatUnits(reserveImpact.trustlineReserve, 7)} XLM (${reserveImpact.trustlineReserve} stroops) in reserve. `
              : "You already hold a USDC trustline; no new reserve is locked. "}
            Network fee: {formatUnits(reserveImpact.networkFee, 7)} XLM.
            {reserveImpact.sourceSpend > 0n &&
              ` Converting spends up to ${formatUnits(reserveImpact.sourceSpend, 7)} XLM.`}{" "}
            Spendable XLM after signing: {formatUnits(reserveImpact.projectedSpendable, 7)} XLM.
          </p>
        )}
        {quote?.conversion && needsTrustline && reserveError && (
          <p className={styles.error}>{reserveError}</p>
        )}
        {!checkpoint && result?.failure && (
          <p role="status" className={styles.assetNote}>
            {result.failure.stage === "broadcast"
              ? message("sourceBroadcastUnknown")
              : message("sourceConfirmationUnavailable")}{" "}
            {message("sourceCheckBeforeApproval")}
          </p>
        )}
        {!checkpoint && busy && (
          <p role="status" className={styles.progress}>
            <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
            {message(step === "conversion" ? "stepConversion" : "stepBridge")}:{" "}
            {phaseMessage(phase, translations)}.
          </p>
        )}
        {!checkpoint && busy && phase === "pending" && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => waitController.current?.abort()}
          >
            {message("stopWaiting")}
          </button>
        )}
        {checkpoint ? (
          <button
            id={recoveryOpen ? undefined : "pending-recovery"}
            type="button"
            className={styles.primary}
            onClick={() => {
              setOpenedRecovery(recoveryKey);
            }}
          >
            Check saved record <ArrowRight size={18} aria-hidden="true" />
          </button>
        ) : !wallet.isConnected ? (
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              void wallet.connect();
            }}
            disabled={wallet.isConnecting}
          >
            <Wallet size={17} aria-hidden="true" />
            {wallet.isConnecting ? "Connecting wallet..." : "Connect Stellar wallet"}
            <ArrowUpRight size={18} aria-hidden="true" />
          </button>
        ) : (
          <button
            ref={reviewAction}
            aria-describedby="bridge-action-help"
            aria-busy={fetching || simulating}
            type="button"
            className={styles.primary}
            disabled={reviewBlocked}
            onClick={() => {
              if (reviewBlocked || !wallet.address) return;
              const intent = makeReviewedIntent(
                wallet.address,
                quote.source,
                recipient,
                quote.bridge,
                quote.sourceAmount,
                quote.conversion?.sourceMax ?? null,
                quote.conversion ? "conversion" : "bridge",
                destination,
                route,
              );
              setReviewApproval({
                account: wallet.address,
                network: TESTNET.networkPassphrase,
                operation: quote.conversion ? "conversion" : "bridge",
                reviewedAt: new Date().toISOString(),
              });
              setReviewed({
                key: quoteKey,
                quote,
                intent,
                simulation,
                addTrustline: needsTrustline,
                representationAcknowledged: false,
              });
              setQuoteDiff(null);
              setReviewing(true);
            }}
          >
            {wallet.networkMismatch
              ? "Switch to Stellar Testnet"
              : simulating
                ? "Estimating bridge fees..."
                : simulationError
                  ? "Refresh to retry simulation"
                  : message("reviewTransfer")}
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        )}
        <p id="bridge-action-help" role="status" className={styles.reviewNote} hidden={!actionHelp}>
          {actionHelp}
        </p>
        {runtime.deploymentReady &&
          feeCapability !== "available" &&
          feeCapability !== "checking" && (
            <button type="button" className={styles.secondary} onClick={runtime.refresh}>
              Retry live fees
            </button>
          )}
        <details className={styles.support}>
          <summary>
            Share transfer setup <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={() => void shareConfiguration()}
          >
            Copy setup link
          </button>
          {shareStatus && (
            <p role="status" className={styles.reviewNote}>
              {shareStatus}
            </p>
          )}
        </details>
        <details className={styles.support}>
          <summary>
            New to testnet? Get started <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <p>Use test assets only. Fund your wallet with XLM for network fees and relay gas.</p>
          <a
            href="https://laboratory.stellar.org/account/fund"
            target="_blank"
            rel="noopener noreferrer"
          >
            Get testnet XLM <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <a href="https://faucet.circle.com/" target="_blank" rel="noopener noreferrer">
            Get testnet USDC <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <p>
            Add the USDC trustline before using Circle&apos;s faucet. Conversion from another token
            can create the trustline with your signature.
          </p>
        </details>
      </section>
      {picker === "source" && (
        <SourceAssetPicker
          selected={source}
          balances={balances}
          pendingRecovery={checkpoint?.source ?? null}
          onSelect={(asset) => {
            // Editing the form never removes a signed operation or its original intent.
            // The pending card keeps its own account, amount and explicit bridge review.
            setSource(asset);
            invalidateQuote();
            setError(
              checkpoint?.stage === "conversion" && !checkpointForAsset(checkpoint, asset)
                ? "Your saved conversion belongs to the previous source asset. Check its status and review its bridge separately before starting another transfer."
                : null,
            );
          }}
          onClose={() => {
            setPicker(null);
          }}
        />
      )}
      {picker === "destination" && (
        <DestinationPicker
          destination={destination}
          route={route}
          onSelect={(next, bridge) => {
            if (next !== destination || bridge !== route) setRouteSignal((signal) => signal + 1);
            setDestination(next);
            setRoute(bridge);
            invalidateQuote();
            setError(null);
          }}
          onClose={() => {
            setPicker(null);
          }}
        />
      )}
      {reviewing && reviewed && (
        <ReviewDialog
          onClose={() => {
            setReviewing(false);
            setReviewed(null);
            invalidateQuote();
          }}
          footer={
            <>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => {
                  setReviewing(false);
                  setReviewed(null);
                  invalidateQuote();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.primary}
                aria-describedby="approval-phase-status"
                disabled={
                  busy ||
                  laneRefreshing ||
                  !lane?.available ||
                  !reviewed.representationAcknowledged ||
                  reviewedReserveInsufficient ||
                  (!!reviewed.quote.conversion && !reserve) ||
                  (!reviewed.quote.conversion &&
                    (simulating || !!simulationError || !simulation)) ||
                  !!quoteDiff?.materialWorsening ||
                  !wallet.isReady
                }
                onClick={() => {
                  void submit();
                }}
              >
                {message(
                  simulating
                    ? "simulationEstimating"
                    : simulationError
                      ? "approvalBlocked"
                      : "confirmInWallet",
                )}{" "}
                <ArrowUpRight size={17} aria-hidden="true" />
              </button>
            </>
          }
        >
          <WalletReturnNotice notice={wallet.walletReturn} onDismiss={wallet.clearWalletReturn} />
          <ApprovalPhaseStatus busy={busy} phase={phase} />
          <div className={styles.reviewTotal}>
            <span>{message(reviewed.quote.conversion ? "reviewSendMaximum" : "reviewSend")}</span>
            <strong>
              <bdi dir="ltr">
                {amountLabel(
                  reviewed.quote.sourceAmount,
                  7,
                  reviewed.quote.source.code,
                  translations,
                )}
              </bdi>
            </strong>
            <ArrowDown size={20} aria-hidden="true" />
            <span>{message("reviewReceive")}</span>
            <strong>
              <bdi dir="ltr">
                {amountLabel(
                  reviewed.quote.bridge.destinationAmount,
                  destinationDecimals(reviewed.quote.bridge.route),
                  receiveSymbol(reviewed.quote.bridge.route),
                  translations,
                )}
              </bdi>
            </strong>
          </div>
          <p className={styles.reviewNote}>
            From Stellar Testnet to {destinationFor(reviewed.quote.bridge.destination).name} via{" "}
            {provider(reviewed.quote.bridge.route)}.
          </p>
          <section className={styles.reviewNote} aria-label="Destination token identity">
            <h3>Destination token you will receive</h3>
            {reviewed.quote.bridge.destinationToken &&
            reviewed.quote.bridge.destinationTokenDecimals ===
              destinationDecimals(reviewed.quote.bridge.route) ? (
              <>
                <p>
                  {reviewed.quote.bridge.route === 0
                    ? "Circle CCTP native USDC"
                    : "Axelar ITS USDC representation"}
                  {" · "}
                  {reviewed.quote.bridge.destinationTokenDecimals} decimals
                </p>
                <p className={styles.address}>
                  Token contract: <code dir="ltr">{reviewed.quote.bridge.destinationToken}</code>
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={reviewed.representationAcknowledged}
                    onChange={(event) => {
                      setReviewed((current) => {
                        if (!current) return current;
                        return {
                          ...current,
                          representationAcknowledged: event.currentTarget.checked,
                        };
                      });
                    }}
                  />
                  I understand this transfer delivers the token at this address and precision.
                  Stellar source confirmation does not mean destination delivery.
                </label>
              </>
            ) : (
              <p role="alert">
                The destination token identity has not been verified. Review is blocked.
              </p>
            )}
          </section>
          <p className={styles.address}>
            Recipient: <bdi dir="ltr">{validateRecipient(recipient, destination)}</bdi>
          </p>
          {reviewed.quote.source.issuer && reviewed.quote.source.id !== USDC.id && (
            <p className={styles.address}>
              Source issuer: <bdi dir="ltr">{reviewed.quote.source.issuer}</bdi>
            </p>
          )}
          {reviewApproval && (
            <ApprovalDetails
              approval={reviewApproval}
              quote={reviewed.quote.bridge}
              {...(reviewed.quote.source.issuer ? { issuer: reviewed.quote.source.issuer } : {})}
              amounts={buildBridgeApprovalAmounts({
                bridge: reviewed.quote.bridge,
                source: reviewed.quote.source,
                sourceAmount: reviewed.quote.sourceAmount,
                conversion: reviewed.quote.conversion,
                addTrustline: reviewed.addTrustline,
                impact: reviewedImpact,
                simulation: reviewed.simulation,
                message,
              })}
            />
          )}
          <p className={styles.reviewNote}>
            {issuerVerificationLabel(reviewed.quote.source)}.{" "}
            {trustlineLabel(reviewed.quote.source)}.
          </p>
          {reviewed.quote.conversion && (
            <ConversionIntent
              conversion={reviewed.quote.conversion}
              addTrustline={reviewed.addTrustline}
            />
          )}
          {reviewed.quote.conversion && reviewedImpact && (
            <p
              className={styles.reviewNote}
              role={reviewedReserveInsufficient ? "alert" : undefined}
            >
              {reviewedImpact.addsTrustline
                ? `This signature also opens your USDC trustline, locking ${formatUnits(reviewedImpact.trustlineReserve, 7)} XLM (${reviewedImpact.trustlineReserve} stroops) as reserve.`
                : "Your USDC trustline already exists; no new reserve is locked."}{" "}
              Network fee {formatUnits(reviewedImpact.networkFee, 7)} XLM
              {reviewedImpact.sourceSpend > 0n &&
                `, up to ${formatUnits(reviewedImpact.sourceSpend, 7)} XLM converted`}
              . Spendable XLM after signing: {formatUnits(reviewedImpact.projectedSpendable, 7)}{" "}
              XLM.
            </p>
          )}
          <QuoteDetails quote={reviewed.quote.bridge} simulation={reviewed.simulation} />
          {quoteDiff && (
            <section className={styles.quoteDiff} aria-label="Refreshed quote comparison">
              <QuoteDiffDetails diff={quoteDiff} />
            </section>
          )}
          <RouteComparison
            routes={reviewed.quote.routes}
            selected={reviewed.quote.bridge.route}
            onSelect={(next) => {
              setReviewing(false);
              setReviewed(null);
              setRoute(next);
              invalidateQuote();
              setError(null);
            }}
          />
          {reviewed.quote.conversion && (
            <p className={styles.reviewNote}>
              Two signatures: convert to USDC, then review the bridge simulation and its fees. Price
              tolerance is 0.5%. If the bridge cannot proceed, your converted USDC remains in your
              wallet.
            </p>
          )}
          {simulationError && (
            <p role="alert" className={styles.error}>
              Simulation failed: {simulationError}. Approval blocked.
            </p>
          )}
        </ReviewDialog>
      )}
    </>
  );
}
