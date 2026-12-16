"use client";
import { useEffect, useId, useRef, useState } from "react";
import {
  checkpointIdentity,
  describeRecoveryCheckpoint,
  getTransferCheckpoint,
  type TransferCheckpoint,
} from "../../contracts/checkpoint";
import {
  reconcileCheckpointImport,
  retainRecoveryAudit,
  type RecoveryAudit,
} from "../../lib/checkpoint-reconciliation";
import { recoveryDiagnosticReadings } from "../../lib/recovery-diagnostics";
import { useMessages } from "../../lib/runtime-capabilities-context";
import styles from "./Bridge.module.css";

export function CheckpointRecoveryInspector({ checkpoint }: { checkpoint: TransferCheckpoint }) {
  const message = useMessages();
  const diagnosticsId = useId();
  const diagnosticsRegionId = useId();
  const [raw, setRaw] = useState("");
  const [audit, setAudit] = useState<{ identity: string; value: RecoveryAudit } | null>(null);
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
  const versionMetadata = describeRecoveryCheckpoint(checkpoint);
  const readings = activeAudit ? recoveryDiagnosticReadings(activeAudit, now) : null;
  useEffect(() => {
    if (!activeAudit) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [activeAudit]);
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
      setNow(Date.now());
      try {
        await retainRecoveryAudit(result);
      } catch {
        if (active()) setError(message("recoveryAuditSaveFailed"));
      }
    } catch (cause) {
      if (active())
        setError(cause instanceof Error ? cause.message : message("recoveryCompareFailed"));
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
      <label htmlFor="recovery-import">{message("recoveryMetadata")}</label>
      <textarea
        id="recovery-import"
        aria-describedby="recovery-import-help"
        maxLength={16384}
        value={raw}
        onChange={(event) => {
          request.current?.abort();
          request.current = null;
          setRaw(event.target.value);
          setChecking(false);
          setAudit(null);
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
        >
          {checking && <p role="status">{message("recoveryDiagnosticsUpdating")}</p>}
          {!checking && !readings && <p>{message("recoveryDiagnosticsEmpty")}</p>}
          {readings && (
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
              {readings.records.map((record, index) => (
                <p key={index}>
                  {message("recoveryAuditRecord", {
                    number: String(index + 1),
                    hash: record.hash,
                    status: record.status,
                    source: record.source,
                  })}
                </p>
              ))}
              {activeAudit && (
                <a
                  className={styles.transactionLink}
                  download="hyperion-recovery-audit.json"
                  href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(activeAudit))}`}
                >
                  {message("recoveryAuditDownload")}
                </a>
              )}
            </>
          )}
        </div>
      </details>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </details>
  );
}
