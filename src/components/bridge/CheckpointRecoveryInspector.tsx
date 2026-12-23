"use client";
import Link from "next/link";
import type { Route } from "next";
import { useEffect, useId, useRef, useState } from "react";
import {
  checkpointIdentity,
  describeRecoveryCheckpoint,
  importCheckpoint,
  getTransferCheckpoint,
  type TransferCheckpoint,
} from "../../contracts/checkpoint";
import type { TransactionResult } from "../../contracts/stellar";
import {
  reconcileCheckpointImport,
  retainRecoveryAudit,
  type RecoveryAudit,
} from "../../lib/checkpoint-reconciliation";
import {
  recoveryDiagnosticReadings,
  recoveryLookupStatus,
} from "../../lib/recovery-diagnostics";
import { useMessages } from "../../lib/runtime-capabilities-context";
import { RecoveryFixtureViewer } from "./RecoveryFixtureViewer";
import styles from "./Bridge.module.css";

export function CheckpointRecoveryInspector({
  checkpoint,
  sourceResult,
}: {
  checkpoint: TransferCheckpoint;
  sourceResult: TransactionResult | null;
}) {
  const message = useMessages();
  const diagnosticsId = useId();
  const diagnosticsRegionId = useId();
  const [raw, setRaw] = useState("");
  const [audit, setAudit] = useState<{ identity: string; value: RecoveryAudit } | null>(null);
  const [failedAttempt, setFailedAttempt] = useState<{ identity: string; at: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const request = useRef<AbortController | null>(null);
  const identity = checkpointIdentity(checkpoint) + ":" + String(checkpoint.revision ?? 0);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [identity],
  );
  const activeAudit = audit?.identity === identity ? audit.value : null;
  const activeFailedAttempt = failedAttempt?.identity === identity ? failedAttempt : null;
  const observedSourceStatus =
    sourceResult?.txHash === checkpoint.txHash ? sourceResult.status : null;
  const versionMetadata = describeRecoveryCheckpoint(checkpoint);
  const readings = activeAudit ? recoveryDiagnosticReadings(activeAudit, now) : null;
  const lookupStatus = recoveryLookupStatus(
    readings?.checkedAt ?? null,
    activeFailedAttempt?.at ?? readings?.checkedAt ?? null,
    Boolean(activeFailedAttempt),
    now,
  );
  useEffect(() => {
    if (!activeAudit && !activeFailedAttempt) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [activeAudit, activeFailedAttempt]);
  const check = async () => {
    if (request.current || !raw.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    const active = () => {
      const saved = getTransferCheckpoint();
      return (
        !controller.signal.aborted &&
        saved &&
        checkpointIdentity(saved) + ":" + String(saved.revision ?? 0) === identity
      );
    };
    setChecking(true);
    setError(null);
    try {
      const result = await reconcileCheckpointImport(raw, checkpoint, controller.signal);
      if (!active()) return;
      setAudit({ identity, value: result });
      setFailedAttempt(null);
      setNow(Date.now());
      try {
        await retainRecoveryAudit(result);
      } catch {
        if (active()) setError(message("recoveryAuditSaveFailed"));
      }
    } catch (cause) {
      if (active()) {
        setFailedAttempt({ identity, at: new Date().toISOString() });
        setNow(Date.now());
        setError(cause instanceof Error ? cause.message : message("recoveryCompareFailed"));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setChecking(false);
      }
    }
  };
  return (
    <details className={styles.recoveryInspector}>
      <summary>{message("recoveryCompare")}</summary>
      <section className={styles.recoveryVersion} aria-label="Recovery record version">
        <p>{versionMetadata.schemaLabel}</p>
        <p>{versionMetadata.deploymentDescription}</p>
        <p>{versionMetadata.readableFacts}</p>
      </section>
      <p id="recovery-import-help">{message("recoveryCompareHelp")}</p>
      {activityHref && (
        <Link
          className={styles.transactionLink}
          href={
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            activityHref as Route
          }
        >
          View this record in Activity
        </Link>
      )}
      {observedSourceStatus && (
        <div role="status">
          <p>
            {observedSourceStatus === "pending"
              ? message("recoverySourcePending")
              : observedSourceStatus === "confirmed"
                ? checkpoint.stage === "conversion"
                  ? message("recoverySourceConfirmedConversion")
                  : message("recoverySourceConfirmedBridge")
                : message("recoverySourceFailed")}
          </p>
        </div>
      )}
      <label htmlFor="recovery-import">{message("recoveryMetadata")}</label>
      <textarea
        id="recovery-import"
        dir="ltr"
        aria-describedby="recovery-import-help"
        maxLength={16384}
        value={raw}
        onChange={(event) => {
          request.current?.abort();
          request.current = null;
          setRaw(event.target.value);
          setChecking(false);
          setAudit(null);
          setFailedAttempt(null);
          setError(null);
        }}
        rows={5}
      />
      <button
        type="button"
        className={styles.secondary}
        disabled={!raw.trim()}
        aria-disabled={checking || !raw.trim()}
        onClick={() => {
          void check();
        }}
      >
        {checking ? message("recoveryBothChecking") : message("recoveryEvidenceCheck")}
      </button>
      {checking && (
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            request.current?.abort();
            request.current = null;
            setChecking(false);
          }}
        >
          {message("recoveryCompareCancel")}
        </button>
      )}
      <details className={styles.recoveryDiagnostics}>
        <summary id={diagnosticsId}>{message("recoveryDiagnostics")}</summary>
        <div
          id={diagnosticsRegionId}
          className={styles.recoveryDiagnosticsBody}
          role="region"
          aria-labelledby={diagnosticsId}
          aria-live="polite"
          aria-atomic="false"
          tabIndex={0}
          data-checked-at={readings?.checkedAt}
          data-observation-state={lookupStatus.state}
          data-failed-attempt-at={
            lookupStatus.lastAttemptFailed ? (lookupStatus.lastAttemptAt ?? undefined) : undefined
          }
        >
          {checking && <p role="status">{message("recoveryDiagnosticsUpdating")}</p>}
          {!checking && !readings && !activeFailedAttempt && (
            <p>{message("recoveryDiagnosticsEmpty")}</p>
          )}
          {!readings && activeFailedAttempt && <p>{message("recoveryLastSuccessUnknown")}</p>}
          {lookupStatus.lastAttemptFailed &&
            lookupStatus.lastAttemptAt &&
            lookupStatus.lastAttemptElapsed && (
              <p data-failed-attempt={lookupStatus.lastAttemptAt}>
                {message("recoveryFailedAttempt", {
                  time: lookupStatus.lastAttemptAt,
                  elapsed: lookupStatus.lastAttemptElapsed,
                })}
              </p>
            )}
          {activeAudit && readings && (
            <>
              <p role="status">
                {readings.unresolved
                  ? message("recoveryUnresolvedAudit")
                  : message("recoveryTerminalAudit")}
              </p>
              <p>
                {message("recoveryAuditChecked", {
                  time: readings.checkedAt,
                  comparison: readings.comparison,
                })}
              </p>
              <p data-elapsed={readings.elapsed}>
                {message("recoveryAuditElapsed", { elapsed: readings.elapsed })}
              </p>
              {readings.records.map((record, index) => {
                const recordCheckpoint = importCheckpoint(
                  activeAudit.records[index]?.metadata ?? "",
                );
                return (
                  <div key={index}>
                    <p>
                      {message("recoveryAuditRecord", {
                        number: String(index + 1),
                        hash: record.hash,
                        status: record.status,
                        source: record.source,
                      })}
                    </p>
                    <p>
                      {record.status === "unknown"
                        ? message("recoverySourceUnresolved")
                        : record.status === "failed"
                          ? message("recoverySourceFailed")
                          : recordCheckpoint?.stage === "conversion"
                            ? message("recoverySourceConfirmedConversion")
                            : message("recoverySourceConfirmedBridge")}
                    </p>
                    {(() => {
                      const href = recordCheckpoint ? recoveryActivityHref(recordCheckpoint) : null;
                      return href ? (
                        <Link
                          className={styles.transactionLink}
                          href={
                            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
                            href as Route
                          }
                        >
                          View record {index + 1} in Activity
                        </Link>
                      ) : null;
                    })()}
                  </div>
                );
              })}
              <a
                className={styles.transactionLink}
                download="hyperion-recovery-audit.json"
                href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(activeAudit))}`}
              >
                {message("recoveryAuditDownload")}
              </a>
            </>
          )}
        </div>
      </details>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {process.env.NODE_ENV !== "production" && <RecoveryFixtureViewer />}
    </details>
  );
}
