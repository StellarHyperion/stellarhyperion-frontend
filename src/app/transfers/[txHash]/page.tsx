"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import { Column } from "../../../components/chrome";
import {
  fetchTransferByTx,
  getRouteName,
  subscribeTransferActivity,
  type FormattedTransfer,
  type RailTransitionEvent,
  type TransferActivityTransport,
} from "../../../api";
import { readTransaction, errorMessage, type TransactionResult } from "../../../contracts";
import { STELLAR_DEPLOYMENT } from "../../../config/testnet";
import {
  formatTokenAmount,
  formatTokenIdentity,
  getExplorerUrl,
  getOptionalExplorerUrl,
} from "../../../lib/format";
import {
  destinationTransactionLinkLabel,
  hasVerifiedDestinationEvidence,
  getEvidenceAwareStage,
} from "../../../lib/evidence";
import { deliveryProofState, describeProofLegStatus } from "../../../lib/proof-state";
import { EvidenceTimeline } from "../../../components/transfers/EvidenceTimeline";
import { CopyableIdentifier } from "../../../components/transfers/CopyableIdentifier";
import { useVisibilityPoll } from "../../../lib/visibility-poll";
import { ActivityRequestGuard } from "../../../lib/activity-request";
import { readTransfersReturnHref } from "../../../lib/transfer-filters";
import {
  browserTitle,
  TRANSFER_DETAIL_MISSING_TITLE,
  transferDetailTitle,
} from "../../../lib/transfer-detail-title";
import {
  buildTransferSectionUrl,
  DESTINATION_DETAILS_SECTION_ID,
  parseTransferSectionFragment,
  SOURCE_DETAILS_SECTION_ID,
  type TransferDetailSectionId,
} from "../../../lib/transfer-section-links";
import styles from "./page.module.css";
export default function TransferDetailPage({ params }: { params: Promise<{ txHash: string }> }) {
  const { txHash } = use(params);
  const searchParams = useSearchParams();
  const backHref = readTransfersReturnHref(searchParams.toString());
  const validHash = /^[0-9a-f]{64}$/i.test(txHash);
  useEffect(() => {
    if (!validHash) document.title = browserTitle(TRANSFER_DETAIL_MISSING_TITLE);
  }, [validHash]);
  if (!validHash)
    return (
      <Column>
        <Link href={backHref}>Back to transfer history</Link>
        <h1 className="display">Invalid transaction hash</h1>
        <p role="alert">
          Enter a 64-character Stellar transaction hash. No chain or indexer lookup was made for
          this input.
        </p>
      </Column>
    );
  return (
    <TransferDetailContent
      key={txHash.toLowerCase()}
      txHash={txHash.toLowerCase()}
      backHref={backHref}
    />
  );
}
function SectionShareControl({
  sectionId,
  label,
}: {
  readonly sectionId: TransferDetailSectionId;
  readonly label: string;
}) {
  const [feedback, setFeedback] = useState<"idle" | "copied" | "failed">("idle");
  const [announcement, setAnnouncement] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAnnouncementRef = useRef("");

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    const shareUrl = buildTransferSectionUrl(window.location.href, sectionId);
    let ok = false;
    try {
      const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
      if (!clipboard?.writeText) throw new Error("Clipboard unavailable");
      await clipboard.writeText(shareUrl);
      ok = true;
    } catch {
      ok = false;
    }
    const baseMessage = ok ? "Copied" : "Copy failed";
    const nextMessage =
      baseMessage === lastAnnouncementRef.current ? `${baseMessage}\u00A0` : baseMessage;
    lastAnnouncementRef.current = nextMessage;
    setFeedback(ok ? "copied" : "failed");
    setAnnouncement(nextMessage);
    timerRef.current = setTimeout(() => {
      setFeedback("idle");
      setAnnouncement("");
      timerRef.current = null;
    }, 2000);
  };

  return (
    <span className={`${styles.sectionShare} ${styles.noPrint}`}>
      <button
        type="button"
        className={styles.copyAction}
        onClick={() => {
          void handleCopy();
        }}
        data-copied={feedback === "copied" ? "" : undefined}
        data-failed={feedback === "failed" ? "" : undefined}
      >
        {label}
      </button>
      <span className={styles.copyStatus} role="status">
        {announcement}
      </span>
    </span>
  );
}

function TransferDetailContent({ txHash, backHref }: { txHash: string; backHref: string }) {
  const [retry, setRetry] = useState(0);
  const [record, setRecord] = useState<FormattedTransfer | null>(null);
  const [origin, setOrigin] = useState<TransactionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [indexerError, setIndexerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [indexerFresh, setIndexerFresh] = useState(false);
  const [activityTransport, setActivityTransport] =
    useState<TransferActivityTransport>("connecting");
  const [railActivity, setRailActivity] = useState<readonly RailTransitionEvent[]>([]);
  const [activityError, setActivityError] = useState<string | null>(null);
  const activityTransferId = record?.id;
  const found = record !== null;
  useEffect(() => {
    document.title = browserTitle(transferDetailTitle({ loading, found }));
  }, [loading, found]);
  const requestGuard = useRef(new ActivityRequestGuard());
  useEffect(() => {
    const guard = requestGuard.current;
    guard.setIdentity(txHash);
    guard.invalidate();
    return () => {
      guard.invalidate();
    };
  }, [txHash]);
  useEffect(() => {
    if (!activityTransferId) return;
    return subscribeTransferActivity(activityTransferId, {
      onUpdate: (next) => {
        if (next.origin.txHash.toLowerCase() !== txHash || next.id !== activityTransferId) return;
        setRecord(next);
        setIndexerError(null);
        setIndexerFresh(true);
        setActivityError(null);
      },
      onTransition: (transition) => {
        setRailActivity((current) =>
          current.some((item) => item.historyId === transition.historyId)
            ? current
            : [...current, transition].slice(-100),
        );
      },
      onTransport: setActivityTransport,
      onError: (cause) => {
        setActivityError(cause.message);
      },
    });
  }, [activityTransferId, txHash]);
  const refreshing = useVisibilityPoll(
    async (signal) => {
      setIndexerFresh(false);
      const guard = requestGuard.current;
      const token = guard.begin();
      const current = () => !signal.aborted && guard.isCurrent(token);
      await Promise.allSettled([
        readTransaction(txHash, signal)
          .then((result) => {
            if (current()) {
              setOrigin(result);
              setError(null);
            }
          })
          .catch((cause: unknown) => {
            if (current()) setError(errorMessage(cause));
          }),
        (record === null || activityTransport === "polling"
          ? fetchTransferByTx(txHash, signal)
          : Promise.resolve(record)
        )
          .then((result) => {
            if (current()) {
              setRecord(result);
              setIndexerError(null);
              setIndexerFresh(true);
            }
          })
          .catch((cause: unknown) => {
            if (current()) {
              setRecord(null);
              setIndexerError(errorMessage(cause));
            }
          }),
      ]);
      if (current()) setLoading(false);
    },
    5_000,
    60_000,
    JSON.stringify([txHash, retry, record?.id ?? null, activityTransport]),
    0,
  );

  const proofLeg = describeProofLegStatus(record, origin);
  const stellarExplorerUrl = getExplorerUrl("stellar-testnet", "tx", txHash);
  const navigatedFragmentRef = useRef<string | null>(null);
  const hasSourceSection = origin !== null || error !== null;
  const hasDestinationSection = record !== null || !loading;

  useEffect(() => {
    navigatedFragmentRef.current = null;
  }, [txHash]);

  useEffect(() => {
    const focusFragmentTarget = (force: boolean) => {
      const targetId = parseTransferSectionFragment(window.location.hash);
      if (!targetId) return;
      if (!force && navigatedFragmentRef.current === targetId) return;
      const element = document.getElementById(targetId);
      if (!element) return;
      navigatedFragmentRef.current = targetId;
      if (typeof element.scrollIntoView === "function") {
        element.scrollIntoView({ behavior: "auto", block: "start" });
      }
      element.focus({ preventScroll: true });
    };

    focusFragmentTarget(false);
    const handleHashChange = () => {
      focusFragmentTarget(true);
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, [hasSourceSection, hasDestinationSection]);

  return (
    <Column>
      <div className={styles.receipt} data-print-receipt>
        <div className={styles.receiptActions}>
          <Link className={styles.noPrint} href={backHref}>
            Back to transfer history
          </Link>
          <button
            type="button"
            className={`${styles.readAction} ${styles.noPrint}`}
            onClick={() => {
              window.print();
            }}
          >
            Print receipt
          </button>
        </div>
        <h1 className="display">Public transfer receipt</h1>
        <p className="mono" dir="ltr" style={{ overflowWrap: "anywhere", userSelect: "text" }}>
          {txHash}
        </p>
        {(loading || refreshing) && <p role="status">Checking fresh chain and indexer status...</p>}
        {(!loading || origin !== null || record !== null) && (
          <section
            className={styles.legPanel}
            aria-labelledby="proof-leg-heading"
            data-proof-leg={proofLeg.kind}
          >
            <h2 id="proof-leg-heading">Proof leg status</h2>
            <p role="status">
              <strong>{proofLeg.label}.</strong> {proofLeg.detail}
            </p>
          </section>
        )}
        {error && !origin && (
          <section
            id={SOURCE_DETAILS_SECTION_ID}
            tabIndex={-1}
            className={styles.legPanel}
            aria-label="Stellar transaction status"
          >
            <div className={styles.sectionHeader}>
              <h2>Stellar transaction</h2>
              <SectionShareControl sectionId={SOURCE_DETAILS_SECTION_ID} label="Copy source link" />
            </div>
            <p role="alert">Source lookup is unavailable: {error}</p>
            {stellarExplorerUrl && (
              <a href={stellarExplorerUrl} target="_blank" rel="noopener noreferrer">
                Check the source on Stellar Explorer
              </a>
            )}
          </section>
        )}
        {error && origin && (
          <>
            <p role="alert">Source lookup is unavailable: {error}</p>
            {stellarExplorerUrl && (
              <a href={stellarExplorerUrl} target="_blank" rel="noopener noreferrer">
                Check the source on Stellar Explorer
              </a>
            )}
          </>
        )}
        {origin && (
          <section
            id={SOURCE_DETAILS_SECTION_ID}
            tabIndex={-1}
            className={styles.legPanel}
            aria-label="Stellar transaction status"
          >
            <div className={styles.sectionHeader}>
              <h2>Stellar transaction</h2>
              <SectionShareControl sectionId={SOURCE_DETAILS_SECTION_ID} label="Copy source link" />
            </div>
            <p role="status">
              {origin.status === "confirmed"
                ? "Confirmed on Stellar Testnet."
                : origin.status === "failed"
                  ? "Failed on Stellar. No transfer was dispatched."
                  : "Outcome unknown from the RPC. Check this hash before submitting again."}
            </p>
            {origin.reason && <p>{origin.reason}</p>}
            {stellarExplorerUrl && (
              <a href={stellarExplorerUrl} target="_blank" rel="noopener noreferrer">
                View on Stellar Explorer
              </a>
            )}
          </section>
        )}
        {!loading && !record && (
          <section
            id={DESTINATION_DETAILS_SECTION_ID}
            tabIndex={-1}
            className={styles.legPanel}
            aria-label="Destination transfer details"
          >
            <div className={styles.sectionHeader}>
              <h2>Destination details</h2>
              <SectionShareControl
                sectionId={DESTINATION_DETAILS_SECTION_ID}
                label="Copy destination link"
              />
            </div>
            {indexerError ? (
              <p role="status">
                {indexerError} Indexed source and destination timestamps and amounts are
                unavailable. Destination delivery cannot be verified here.
              </p>
            ) : (
              <p>
                The indexer has not recorded this transfer yet. Source and destination timestamps
                and indexed amounts are unavailable. This is not proof that the source transaction
                is absent, and source confirmation alone does not verify destination delivery.
              </p>
            )}
          </section>
        )}
        {indexerError && record && (
          <p role="status">
            {indexerError} Indexed source and destination timestamps and amounts are unavailable.
            Destination delivery cannot be verified here.
          </p>
        )}
        {!loading && (error !== null || indexerError !== null || !record) && (
          <button
            type="button"
            className={`${styles.readAction} ${styles.noPrint}`}
            onClick={() => {
              setLoading(true);
              setRetry((value) => value + 1);
            }}
          >
            Retry read-only status lookup
          </button>
        )}
        {record && (
          <section
            id={DESTINATION_DETAILS_SECTION_ID}
            tabIndex={-1}
            className={styles.legPanel}
            aria-label="Indexed transfer status"
          >
            <div className={styles.sectionHeader}>
              <h2>{getRouteName(record.route)}</h2>
              <SectionShareControl
                sectionId={DESTINATION_DETAILS_SECTION_ID}
                label="Copy destination link"
              />
            </div>
            <p role="status">Status: {getEvidenceAwareStage(record)}</p>
            <p role="status">Delivery proof: {deliveryProofState(record, origin)}</p>
            <section className={styles.activityTransport} aria-label="Live backend activity">
              <h3>Live backend activity</h3>
              <p role="status">
                {activityTransport === "live"
                  ? "Connected to the backend activity stream."
                  : activityTransport === "reconnecting"
                    ? "Stream disconnected. Reconnecting from the last backend cursor."
                    : activityTransport === "resyncing"
                      ? "Resynchronizing from the indexed transfer record."
                      : activityTransport === "polling"
                        ? "Live stream unavailable. Refreshing indexed activity by polling."
                        : activityTransport === "complete"
                          ? "Backend activity stream completed for this delivered transfer."
                          : activityTransport === "not-found"
                            ? "The backend no longer has this transfer record."
                            : "Connecting to the backend activity stream."}
              </p>
              <p>
                Source confirmation and destination delivery are separate. Rail transitions are
                backend diagnostics; destination delivery appears only with indexed payment proof.
              </p>
              {activityError && <p role="status">Stream detail: {activityError}</p>}
              {railActivity.length > 0 && (
                <ol aria-label="Backend rail transition history">
                  {railActivity.map((item) => (
                    <li key={item.historyId}>
                      <time dateTime={item.observedAt}>
                        {new Date(item.observedAt).toLocaleString()}
                      </time>{" "}
                      {item.oldStatus ?? "unknown"} to {item.newStatus ?? "unknown"}
                      {item.reason ? ` · ${item.reason}` : ""}
                      {item.evidenceReference ? ` · Reference ${item.evidenceReference}` : ""}
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <EvidenceTimeline transfer={record} />
            <p>
              Sent from {record.origin.chain} to {record.destination.chain}
            </p>
            <p style={{ overflowWrap: "anywhere" }}>
              Destination token:{" "}
              <bdi dir="ltr">
                {formatTokenIdentity(
                  record.destination.token,
                  record.destination.symbol,
                  record.destination.decimals,
                  record.destination.representation,
                )}
              </bdi>
            </p>
            <dl className={styles.amounts} aria-label="Transfer amounts">
              <div>
                <dt>Source amount before fee</dt>
                <dd>
                  {formatTokenAmount(record.origin.grossAmount, record.origin.decimals)}{" "}
                  {record.origin.symbol?.trim() ? record.origin.symbol.trim() : "token"}
                </dd>
              </div>
              <div>
                <dt>Source relay fee</dt>
                <dd>
                  {formatTokenAmount(record.origin.fee, record.origin.decimals)}{" "}
                  {record.origin.symbol?.trim() ? record.origin.symbol.trim() : "token"}
                </dd>
              </div>
              <div>
                <dt>Source amount after fee</dt>
                <dd>
                  {formatTokenAmount(record.origin.netAmount, record.origin.decimals)}{" "}
                  {record.origin.symbol?.trim() ? record.origin.symbol.trim() : "token"}
                </dd>
              </div>
              <div>
                <dt>
                  {hasVerifiedDestinationEvidence(record)
                    ? "Verified destination amount received"
                    : "Destination amount (not verified)"}
                </dt>
                <dd>
                  {record.destination.amount
                    ? `${formatTokenAmount(record.destination.amount, record.destination.decimals)} ${record.destination.symbol?.trim() ? record.destination.symbol.trim() : "token"}`
                    : "Unavailable"}
                  {!hasVerifiedDestinationEvidence(record) && record.destination.amount
                    ? " (candidate only; matching delivery evidence is not verified)"
                    : ""}
                </dd>
              </div>
            </dl>
            <p>
              Source net amount and quote minimum are separate values. Destination amounts are only
              confirmed when matching delivery evidence is verified.
            </p>
            <p style={{ overflowWrap: "anywhere" }}>
              Recipient:{" "}
              <bdi dir="ltr">
                {record.destination.recipient.trim()
                  ? record.destination.recipient.trim()
                  : "Unavailable"}
              </bdi>
            </p>
            {record.proofRevision && record.proofRevision.status !== "valid" && (
              <section aria-label="Proof revision notice">
                <p role="status">
                  Destination evidence was {record.proofRevision.status}; this is a proof revision,
                  not a second source transfer.
                </p>
                {(() => {
                  const previousHash = record.proofRevision.previousTxHash?.trim() ?? "";
                  if (!previousHash) return null;
                  const previousUrl = getOptionalExplorerUrl(
                    record.destination.chain,
                    "tx",
                    previousHash,
                  );
                  return previousUrl ? (
                    <a href={previousUrl} target="_blank" rel="noopener noreferrer">
                      Inspect candidate original destination reference (not verified)
                    </a>
                  ) : (
                    <CopyableIdentifier
                      value={previousHash}
                      label="original destination transaction hash"
                      note={`No block explorer is registered for ${record.destination.chain}.`}
                    />
                  );
                })()}
                {(() => {
                  const replacementHash = record.proofRevision.replacementTxHash?.trim() ?? "";
                  if (!replacementHash) return null;
                  const replacementUrl = getOptionalExplorerUrl(
                    record.destination.chain,
                    "tx",
                    replacementHash,
                  );
                  return replacementUrl ? (
                    <a href={replacementUrl} target="_blank" rel="noopener noreferrer">
                      Inspect candidate replacement destination reference (not verified)
                    </a>
                  ) : (
                    <CopyableIdentifier
                      value={replacementHash}
                      label="replacement destination transaction hash"
                      note={`No block explorer is registered for ${record.destination.chain}.`}
                    />
                  );
                })()}
                {record.proofRevision.reason && <p>{record.proofRevision.reason}</p>}
              </section>
            )}
            {record.rail?.railStatus && <p>Rail reports: {record.rail.railStatus}</p>}
            {(() => {
              const destinationTx = record.destination.txHash?.trim() ?? "";
              if (!destinationTx) return null;
              const destinationTxUrl = getOptionalExplorerUrl(
                record.destination.chain,
                "tx",
                destinationTx,
              );
              return (
                <>
                  {!hasVerifiedDestinationEvidence(record) && (
                    <p>
                      Candidate destination reference only. Matching delivery evidence is not
                      verified.
                    </p>
                  )}
                  {destinationTxUrl ? (
                    <a
                      href={destinationTxUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-evidence-link={
                        hasVerifiedDestinationEvidence(record) ? "verified" : "candidate"
                      }
                    >
                      {destinationTransactionLinkLabel(record)}
                    </a>
                  ) : (
                    <CopyableIdentifier
                      value={destinationTx}
                      label="destination transaction hash"
                      note={`No block explorer is registered for ${record.destination.chain}.`}
                    />
                  )}
                </>
              );
            })()}
            {record.claim ? (
              <div aria-label="Claim recovery">
                <p>
                  Claim number: <strong>{record.claim.id}</strong>
                </p>
                <p>
                  {record.claim.settled
                    ? "The indexer reports this claim as settled. The claim record is not re-read on chain here."
                    : `The indexer reports a claim on the ${record.destination.chain} router for the recorded recipient. Verify its current on-chain state before relying on this status.`}
                </p>
                {!record.claim.settled &&
                  (indexerFresh &&
                  !refreshing &&
                  !indexerError &&
                  record.claim.deployment?.chain === STELLAR_DEPLOYMENT.chain &&
                  record.claim.deployment.router === STELLAR_DEPLOYMENT.router &&
                  record.claim.deployment.revision === STELLAR_DEPLOYMENT.wasmHash ? (
                    <Link href="/#claim-recovery">Recover Stellar claim {record.claim.id}</Link>
                  ) : (
                    <p>
                      This claim is read-only here because its chain, router, or deployment revision
                      is not supported by this app. Open it on the original verified deployment.
                    </p>
                  ))}
              </div>
            ) : (
              <p>
                {hasVerifiedDestinationEvidence(record)
                  ? "No recovery claim. This transfer was delivered to the destination wallet."
                  : "No recovery claim has been recorded for this transfer. A pending transfer does not automatically create a claim."}
              </p>
            )}
          </section>
        )}
      </div>
    </Column>
  );
}
