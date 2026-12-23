"use client";
import { buildTransferDetailHref, transferRowIdentity } from "../../lib/transfer-filters";
import { groupTransfersByObservedDay } from "../../lib/activity-grouping";
import { formatActivityTimestamp, type ActivityTimeMode } from "../../lib/activity-time";
import type { TransferFilters } from "../../api/backend";

import Link from "next/link";
import { type ReactElement } from "react";
import { ExternalLink } from "lucide-react";
import { getRouteName, type FormattedTransfer, type TransferLifecycleStage } from "../../api";
import {
  formatTokenAmount,
  formatTokenIdentity,
  getOptionalExplorerUrl,
  shortenAddress,
  shortenTxHash,
} from "../../lib/format";
import {
  destinationTransactionLinkLabel,
  getEvidenceAwareStage,
  hasVerifiedDestinationEvidence,
} from "../../lib/evidence";
import { EvidenceTimeline } from "./EvidenceTimeline";
import { CopyableAddress } from "../bridge/AssetPicker";
import styles from "./TransferList.module.css";

interface TransferListProps {
  readonly transfers: readonly FormattedTransfer[];
  readonly filters?: TransferFilters;
  readonly groupByDay?: boolean;
  readonly timeMode?: ActivityTimeMode;
}

function getStageClass(stage: TransferLifecycleStage): string {
  switch (stage) {
    case "delivered":
    case "settled":
      return styles.stageDelivered ?? "";
    case "initiated":
    case "attesting":
    case "attested":
    case "delivering":
      return styles.stageInFlight ?? "";
    case "parked":
      return styles.stageParked ?? "";
    case "failed":
      return styles.stageFailed ?? "";
  }
}

function TransferCard({
  transfer: t,
  filters,
  timeMode,
}: {
  readonly transfer: FormattedTransfer;
  readonly filters?: TransferFilters | undefined;
  readonly timeMode: ActivityTimeMode;
}): ReactElement {
  return (
    <article className={styles.transferCard}>
      <div className={styles.cardTop}>
        <div className={styles.routeAndStage}>
          <span className={styles.routeBadge}>{getRouteName(t.route)}</span>
          <span className={`${styles.stageBadge} ${getStageClass(t.stage)}`}>
            {getEvidenceAwareStage(t)}
          </span>
        </div>
        <time className={styles.timestamp} dir="ltr" dateTime={t.origin.observedAt}>
          {formatActivityTimestamp(t.origin.observedAt, timeMode)}
        </time>
      </div>

      <div className={styles.cardBody}>
        <div className={styles.legBlock}>
          <span className={styles.legLabel}>origin</span>
          <span className={styles.chainName}>{t.origin.chain}</span>
          <span className={styles.addressMono} dir="ltr">
            {(() => {
              const sender = t.origin.sender.trim();
              const senderUrl = getOptionalExplorerUrl(t.origin.chain, "address", sender);
              return (
                <>
                  <span>from {sender ? shortenAddress(sender) : "unavailable"}</span>
                  {senderUrl && (
                    <a
                      href={senderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`View sender address ${sender} on ${t.origin.chain} explorer`}
                      className={styles.explorerLink}
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </>
              );
            })()}
            {(() => {
              const originTx = t.origin.txHash.trim();
              const originTxUrl = getOptionalExplorerUrl(t.origin.chain, "tx", originTx);
              if (!originTxUrl) return null;
              return (
                <>
                  <span>(tx: {shortenTxHash(originTx)})</span>
                  <a
                    href={originTxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`View origin transaction ${originTx} on ${t.origin.chain} explorer`}
                    className={styles.explorerLink}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </>
              );
            })()}
          </span>
        </div>

        <div className={styles.legBlock}>
          <span className={styles.legLabel}>destination</span>
          <span className={styles.chainName}>{t.destination.chain}</span>
          <span
            className={styles.addressMono}
            dir="ltr"
            title={formatTokenIdentity(
              t.destination.token,
              t.destination.symbol,
              t.destination.decimals,
              t.destination.representation,
            )}
          >
            token:{" "}
            {formatTokenIdentity(
              t.destination.token,
              t.destination.symbol,
              t.destination.decimals,
              t.destination.representation,
            )}
          </span>
          <span className={styles.addressMono} dir="ltr">
            {(() => {
              const recipient = t.destination.recipient.trim();
              const recipientUrl = getOptionalExplorerUrl(
                t.destination.chain,
                "address",
                recipient,
              );
              return (
                <>
                  <span>to {recipient ? shortenAddress(recipient) : "unavailable"}</span>
                  {recipientUrl && (
                    <a
                      href={recipientUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`View recipient address ${recipient} on ${t.destination.chain} explorer`}
                      className={styles.explorerLink}
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </>
              );
            })()}
            {(() => {
              const destTx = t.destination.txHash?.trim() ?? "";
              const destTxUrl = getOptionalExplorerUrl(t.destination.chain, "tx", destTx);
              if (!destTxUrl) return null;
              return (
                <>
                  <span>(tx: {shortenTxHash(destTx)})</span>
                  <a
                    href={destTxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${destinationTransactionLinkLabel(t)} ${destTx} on ${t.destination.chain} explorer`}
                    className={styles.explorerLink}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </>
              );
            })()}
          </span>
        </div>
      </div>

      <details className={styles.identityDetails}>
        <summary>Inspect full transfer identifiers</summary>
        <div className={styles.identityList}>
          <span>Sender</span>
          <CopyableAddress value={t.origin.sender} label="sender address" />
          <span>Origin transaction</span>
          <CopyableAddress value={t.origin.txHash} label="origin transaction hash" />
          <span>Recipient</span>
          <CopyableAddress value={t.destination.recipient} label="recipient address" />
          {t.destination.txHash && (
            <>
              <span>Destination transaction</span>
              <CopyableAddress value={t.destination.txHash} label="destination transaction hash" />
            </>
          )}
        </div>
      </details>

      {t.claim && (
        <p className={styles.claimInfo}>
          <strong>Claim number: {t.claim.id}</strong>
          <span>
            {t.claim.settled
              ? "The indexer reports this claim as settled."
              : `The indexer reports a claim on ${t.destination.chain}. Open transfer details to verify its on-chain state.`}
          </span>
        </p>
      )}
      {t.proofRevision && t.proofRevision.status !== "valid" && (
        <p className={styles.claimInfo} role="status">
          Evidence {t.proofRevision.status}: destination proof changed. This is not a duplicate
          source transfer.
        </p>
      )}

      <details className={styles.proofDrawer}>
        <summary>Inspect proof evidence</summary>
        <EvidenceTimeline transfer={t} timeMode={timeMode} />
      </details>

      <div className={styles.cardBottom}>
        <div className={styles.amountGroup}>
          <span className={styles.netAmount} dir="ltr">
            <small className={styles.amountLabel}>
              {hasVerifiedDestinationEvidence(t) && t.destination.amount
                ? "Actual received"
                : "Bridged before relay fees"}
            </small>
            {hasVerifiedDestinationEvidence(t) && t.destination.amount ? (
              <>
                {formatTokenAmount(t.destination.amount, t.destination.decimals)}{" "}
                {t.destination.symbol ?? "token"}
              </>
            ) : (
              <>
                {formatTokenAmount(t.origin.netAmount, t.origin.decimals)}{" "}
                {t.origin.symbol ?? "token"}
              </>
            )}
          </span>
          <span className={styles.feeAmount} dir="ltr">
            (fee: {formatTokenAmount(t.origin.fee, t.origin.decimals)} {t.origin.symbol ?? "token"})
          </span>
        </div>
        <Link
          href={buildTransferDetailHref(encodeURIComponent(t.origin.txHash), filters ?? {})}
          className={styles.inspectAction}
        >
          inspect transfer details
        </Link>
      </div>
    </article>
  );
}

export function TransferList({
  transfers,
  filters,
  groupByDay = false,
  timeMode = "local",
}: TransferListProps): ReactElement | null {
  if (transfers.length === 0) return null;

  if (groupByDay) {
    const groups = groupTransfersByObservedDay(transfers, timeMode);
    return (
      <div className={styles.transferList} role="feed" aria-label="Transfers list">
        {groups.map((group, groupIndex) => (
          <section
            key={`${group.dayKey}:${groupIndex}`}
            className={styles.dayGroup}
            aria-label={`Transfers on ${group.label}`}
          >
            <h2 className={styles.dayHeading}>{group.label}</h2>
            {group.transfers.map((t) => (
              <TransferCard
                key={transferRowIdentity(t)}
                transfer={t}
                filters={filters}
                timeMode={timeMode}
              />
            ))}
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className={styles.transferList} role="feed" aria-label="Transfers list">
      {transfers.map((t) => (
        <TransferCard
          key={transferRowIdentity(t)}
          transfer={t}
          filters={filters}
          timeMode={timeMode}
        />
      ))}
    </div>
  );
}
