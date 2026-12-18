import { type ReactElement } from "react";
import type { FormattedTransfer } from "../../api";
import { formatActivityTimestamp, type ActivityTimeMode } from "../../lib/activity-time";
import { getEvidenceTimeline, type EvidenceStage } from "../../lib/evidence";
import { EvidenceProofDrawer } from "./EvidenceProofDrawer";
import { CopyableIdentifier } from "./CopyableIdentifier";
import styles from "./EvidenceTimeline.module.css";

interface EvidenceTimelineProps {
  readonly transfer: FormattedTransfer;
  readonly timeMode?: ActivityTimeMode;
}

function evidenceLink(stage: EvidenceStage): string {
  if (stage.key === "source") return "View confirmed source transaction";
  if (stage.key === "destination") return "View candidate destination transaction (not verified)";
  return "View candidate provider reference (not verified)";
}

function formatObservedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

export function EvidenceTimeline({
  transfer,
  timeMode = "utc",
}: EvidenceTimelineProps): ReactElement {
  return (
    <section aria-label="Source and destination evidence" className={styles.timelineSection}>
      <h3 className={styles.title}>Evidence timeline</h3>
      <ol className={styles.timeline}>
        {getEvidenceTimeline(transfer).map((stage) => {
          const observedAt = formatObservedAt(stage.observedAt);
          return (
            <li key={stage.key} className={`${styles.stage} ${styles[stage.status]}`}>
              <span className={styles.marker} aria-hidden="true" />
              <div className={styles.content}>
                <div className={styles.heading}>
                  <span className={styles.label}>{stage.label}</span>
                  <span className={styles.status}>{stage.status}</span>
                </div>
                <div className={styles.detail}>
                  {stage.detail}
                  {stage.href ? (
                    <>
                      {" "}
                      <a
                        className={styles.link}
                        href={stage.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-evidence-link={stage.linkKind ?? "candidate"}
                      >
                        {stage.linkLabel ?? evidenceLink(stage)}
                      </a>
                    </>
                  ) : stage.identifier ? (
                    <CopyableIdentifier
                      value={stage.identifier}
                      label={`${stage.label.toLowerCase()} identifier`}
                      note="No block explorer is registered for this chain."
                    />
                  ) : null}
                  <p>
                    Observed at ({timeMode === "utc" ? "UTC" : "Local"}):{" "}
                    {observedAt ? (
                      <time dateTime={observedAt}>
                        {formatActivityTimestamp(observedAt, timeMode)}
                      </time>
                    ) : (
                      "Timestamp unavailable."
                    )}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <EvidenceProofDrawer key={`${transfer.id}:${transfer.origin.txHash}`} transfer={transfer} />
    </section>
  );
}
