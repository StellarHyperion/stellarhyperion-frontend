"use client";

import { useState } from "react";
import { describeRecoveryCheckpoint } from "../../contracts/checkpoint";
import { recoveryDiagnosticReadings } from "../../lib/recovery-diagnostics";
import { SYNTHETIC_RECOVERY_FIXTURES } from "../../lib/recovery-fixtures";
import { useMessages } from "../../lib/runtime-capabilities-context";
import styles from "./Bridge.module.css";

/**
 * Development-only read view for checked-in synthetic recovery cases.
 * Excluded from production builds.
 */
export function RecoveryFixtureViewer() {
  const message = useMessages();
  const [selectedId, setSelectedId] = useState<string>(
    SYNTHETIC_RECOVERY_FIXTURES[0]?.id ?? "pending-bridge",
  );

  if (process.env.NODE_ENV === "production") return null;

  const fixture =
    SYNTHETIC_RECOVERY_FIXTURES.find((item) => item.id === selectedId) ??
    SYNTHETIC_RECOVERY_FIXTURES[0];
  if (!fixture) return null;

  const versionMetadata = describeRecoveryCheckpoint(fixture.checkpoint);
  const readings = recoveryDiagnosticReadings(fixture.audit);

  return (
    <details className={styles.recoveryDiagnostics} data-testid="recovery-fixture-viewer">
      <summary>Development recovery fixture viewer (synthetic)</summary>
      <div className={styles.recoveryDiagnosticsBody}>
        <p>
          Offline read-only view of checked-in synthetic recovery cases. User checkpoint files are
          never imported here.
        </p>
        <label htmlFor="recovery-fixture-select">Synthetic recovery case</label>
        <select
          id="recovery-fixture-select"
          aria-label="Synthetic recovery case"
          value={fixture.id}
          onChange={(event) => {
            setSelectedId(event.target.value);
          }}
        >
          {SYNTHETIC_RECOVERY_FIXTURES.map((item) => (
            <option key={item.id} value={item.id}>
              [{item.category}] {item.label}
            </option>
          ))}
        </select>
        <p>{fixture.summary}</p>
        <section className={styles.recoveryVersion} aria-label="Synthetic fixture metadata">
          <p>{versionMetadata.schemaLabel}</p>
          <p>{versionMetadata.deploymentDescription}</p>
          <p>{versionMetadata.readableFacts}</p>
        </section>
        {fixture.observedSourceStatus && (
          <div role="status">
            <p>
              {fixture.observedSourceStatus === "pending"
                ? message("recoverySourcePending")
                : fixture.observedSourceStatus === "confirmed"
                  ? fixture.checkpoint.stage === "conversion"
                    ? message("recoverySourceConfirmedConversion")
                    : message("recoverySourceConfirmedBridge")
                  : message("recoverySourceFailed")}
            </p>
          </div>
        )}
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
        {readings.records.map((record, index) => (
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
                  : fixture.checkpoint.stage === "conversion"
                    ? message("recoverySourceConfirmedConversion")
                    : message("recoverySourceConfirmedBridge")}
            </p>
          </div>
        ))}
      </div>
    </details>
  );
}
