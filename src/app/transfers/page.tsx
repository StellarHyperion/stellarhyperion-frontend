"use client";
import Link from "next/link";
import { parseLocalTransfers, useLocalTransfers } from "../../lib/local-transfers";
import { startTransition, useEffect, useRef, useState } from "react";
import { Column } from "../../components/chrome";
import {
  reconcileTransfers,
  type ReconciliationResult,
  fetchTransfers,
  filterTransfers,
  type TransfersResponse,
} from "../../api";
import { TransferList } from "../../components/transfers";
import { errorMessage } from "../../contracts";
import { useVisibilityPoll } from "../../lib/visibility-poll";
import { ActivityRequestGuard } from "../../lib/activity-request";
import { summarizeActivityTimeWindow, type ActivityTimeMode } from "../../lib/activity-time";
import { resolveActivityView } from "../../lib/activity-view";
import { useStellarWallet } from "../../wallets";
import styles from "./page.module.css";
import {
  readTransferFilters,
  validateTransferFilters,
  filterSupportError,
  collectDeploymentOptions,
} from "../../lib/transfer-filters";
import {
  ACTIVITY_FILTER_PRESETS,
  applyActivityFilterPreset,
  buildActivityFilterPresetHref,
  findActivityFilterPreset,
  readActivityFilterPreset,
  type ActivityFilterPresetKey,
} from "../../lib/transfer-filter-presets";

export default function TransfersPage() {
  const { address } = useStellarWallet();
  return <TransfersPageContent key={address ?? "public"} address={address} />;
}
function TransfersPageContent({ address }: { address?: string | null }) {
  const localRaw = useLocalTransfers();
  const localReferences = parseLocalTransfers(localRaw).filter(
    (reference) => reference.checkpoint.account === address,
  );
  const localIdentity = JSON.stringify(localReferences);
  const [search, setSearch] = useState("");
  const [asset, setAsset] = useState("");
  const [deployment, setDeployment] = useState("");
  const [preset, setPreset] = useState<ActivityFilterPresetKey | "">("");
  const [groupByDay, setGroupByDay] = useState(false);
  const [timeMode, setTimeMode] = useState<ActivityTimeMode>("local");
  const [offset, setOffset] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([]);
  const [ready, setReady] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const scope = JSON.stringify([address ?? null, search, offset, cursor, retry, localIdentity]);
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    response: TransfersResponse | null;
    reconciled: ReconciliationResult[];
    error: string | null;
  } | null>(null);
  const current = snapshot?.scope === scope ? snapshot : null;
  const response = current?.response ?? null;
  const reconciled = current?.reconciled ?? [];
  const activePreset = preset ? findActivityFilterPreset(preset) : null;
  const validated = validateTransferFilters({ asset, deployment });
  const deploymentOptions = collectDeploymentOptions(response?.transfers ?? []);
  const filterError =
    urlError ?? validated.error ?? filterSupportError(response?.transfers ?? [], validated.filters);
  const identityTransfers = filterError
    ? []
    : filterTransfers(response?.transfers ?? [], validated.filters);
  const transfers = applyActivityFilterPreset(identityTransfers, activePreset);
  const filtersActive = [
    search.trim(),
    validated.filters.asset,
    validated.filters.deployment,
    activePreset?.key,
  ].some(Boolean);
  const filterTimeWindow = filtersActive ? summarizeActivityTimeWindow(transfers, timeMode) : null;
  const error = current?.error ?? null;
  const requestGuard = useRef(new ActivityRequestGuard());
  useEffect(() => {
    const readUrl = () => {
      const result = readTransferFilters(window.location.search);
      const presetResult = readActivityFilterPreset(window.location.search);
      const presetFilters = presetResult.preset?.filters ?? {};
      const merged = validateTransferFilters({
        asset: result.filters.asset ?? presetFilters.asset ?? "",
        deployment: result.filters.deployment ?? presetFilters.deployment ?? "",
      });
      startTransition(() => {
        setAsset(merged.filters.asset ?? "");
        setDeployment(merged.filters.deployment ?? "");
        setPreset(presetResult.preset?.key ?? "");
        setUrlError(result.error ?? presetResult.error ?? merged.error);
        setOffset(0);
        setCursor(null);
        setCursorHistory([]);
        setReady(true);
      });
    };
    readUrl();
    window.addEventListener("popstate", readUrl);
    return () => {
      window.removeEventListener("popstate", readUrl);
    };
  }, []);
  useEffect(() => {
    const guard = requestGuard.current;
    guard.setIdentity(scope);
    guard.invalidate();
    return () => {
      guard.invalidate();
    };
  }, [scope]);
  const refreshing = useVisibilityPoll(
    async (signal) => {
      if (!ready) return;
      const guard = requestGuard.current;
      const token = guard.begin();
      setLoading(true);
      try {
        const [historyResult, localResult] = await Promise.allSettled([
          fetchTransfers(
            {
              ...(address ? { sender: address } : {}),
              search,
              limit: "20",
              ...(cursor ? { cursor } : { offset: String(offset) }),
            },
            signal,
          ),
          address ? reconcileTransfers(address, localReferences, signal) : Promise.resolve([]),
        ]);
        if (signal.aborted || !guard.isCurrent(token)) return;
        setSnapshot({
          scope,
          response:
            historyResult.status === "fulfilled"
              ? {
                  ...historyResult.value,
                  transfers: historyResult.value.transfers.filter(
                    (record) => !address || record.origin.sender === address,
                  ),
                }
              : null,
          reconciled: localResult.status === "fulfilled" ? localResult.value : [],
          error: historyResult.status === "rejected" ? errorMessage(historyResult.reason) : null,
        });
      } finally {
        if (!signal.aborted && guard.isCurrent(token)) setLoading(false);
      }
    },
    10_000,
    60_000,
    scope,
    300,
  );
  const pending = loading || refreshing || current === null;
  const view = resolveActivityView({
    pending,
    error,
    filterError,
    count: transfers.length,
    filtersActive,
  });

  const updateFilter = (name: "asset" | "deployment", value: string) => {
    if (name === "asset") setAsset(value);
    else setDeployment(value);
    setUrlError(null);
    const result = validateTransferFilters({ asset, deployment, [name]: value });
    if (result.error) return;
    const params = new URLSearchParams(window.location.search);
    for (const key of ["asset", "deployment"] as const) {
      const identity = result.filters[key];
      if (identity) params.set(key, identity);
      else params.delete(key);
    }
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };
  const selectPreset = (key: ActivityFilterPresetKey | null) => {
    const next = key ? findActivityFilterPreset(key) : null;
    const clearingPresetFilters =
      !next &&
      activePreset !== null &&
      activePreset.filters.asset === asset &&
      activePreset.filters.deployment === deployment;
    const nextFilters = validateTransferFilters({
      asset: next?.filters.asset ?? (clearingPresetFilters ? "" : asset),
      deployment: next?.filters.deployment ?? (clearingPresetFilters ? "" : deployment),
    });
    if (nextFilters.error) return;
    setPreset(next?.key ?? "");
    setAsset(nextFilters.filters.asset ?? "");
    setDeployment(nextFilters.filters.deployment ?? "");
    setUrlError(null);
    setOffset(0);
    setCursor(null);
    setCursorHistory([]);
    const params = new URLSearchParams(window.location.search);
    if (next) params.set("preset", next.key);
    else params.delete("preset");
    for (const field of ["asset", "deployment"] as const) {
      const identity = nextFilters.filters[field];
      if (identity) params.set(field, identity);
      else params.delete(field);
    }
    const query = params.toString();
    window.history.pushState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };
  const clearFilters = () => {
    setAsset("");
    setDeployment("");
    setPreset("");
    setUrlError(null);
    const params = new URLSearchParams(window.location.search);
    params.delete("asset");
    params.delete("deployment");
    params.delete("preset");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };
  const resetFilters = () => {
    setSearch("");
    setAsset("");
    setDeployment("");
    setPreset("");
    setUrlError(null);
    setOffset(0);
    setCursor(null);
    setCursorHistory([]);
    const params = new URLSearchParams(window.location.search);
    params.delete("asset");
    params.delete("deployment");
    params.delete("preset");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };
  return (
    <Column>
      <h1 className="display">Transfer history</h1>
      <p className="lede">
        {address
          ? "Transfers sent by your connected Stellar account."
          : "Recent transfers. Connect your wallet to see your own."}
      </p>
      <p className={styles.claimNote}>
        This history refreshes from indexed backend records. Open a transfer to follow its resumable
        live activity stream; destination delivery is shown only when independently verified.
      </p>
      {localReferences.length > 0 && (
        <section className={styles.indexerStatus} aria-label="Recent local source references">
          <h2>Recent local sends</h2>
          <p>
            These public source references are retained in this browser. Source confirmation and
            destination delivery are checked separately.
          </p>
          {localReferences.map((reference) => {
            const result = reconciled.find(
              (item) => item.reference.checkpoint.txHash === reference.checkpoint.txHash,
            );
            return (
              <article className={styles.localReference} key={reference.checkpoint.txHash}>
                <Link href={`/transfers/${reference.checkpoint.txHash}`}>
                  {reference.checkpoint.txHash}
                </Link>
                <p>
                  {reference.sourceStatus === "confirmed"
                    ? "Source confirmation saved locally."
                    : reference.sourceStatus === "failed"
                      ? "Source failure saved locally."
                      : "Signed source hash; outcome unknown."}
                </p>
                <p role="status">
                  {result?.transfer
                    ? "Matching indexed reference found. Open details for delivery evidence."
                    : result?.error
                      ? `Indexer lookup unavailable: ${result.error} The local source reference is retained.`
                      : "Not indexed yet. The local source reference is retained."}
                </p>
              </article>
            );
          })}
        </section>
      )}
      {response && response.coverage?.complete !== true && (
        <p className={styles.claimNote}>Older transfers may be missing from this history.</p>
      )}
      <input
        className={styles.searchInput}
        aria-label="Search indexed transfers"
        placeholder="Transaction, recipient or nonce"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setOffset(0);
          setCursor(null);
          setCursorHistory([]);
        }}
      />
      <nav className={styles.filterPresets} aria-label="Activity filter presets">
        {ACTIVITY_FILTER_PRESETS.map((item) => (
          <Link
            key={item.key}
            href={buildActivityFilterPresetHref(item, validated.filters)}
            aria-current={preset === item.key ? "true" : undefined}
            onClick={(event) => {
              event.preventDefault();
              selectPreset(item.key);
            }}
          >
            {item.label}
          </Link>
        ))}
        {preset && (
          <button
            type="button"
            className={styles.readAction}
            onClick={() => {
              selectPreset(null);
            }}
          >
            All transfers
          </button>
        )}
      </nav>
      {activePreset && <p className={styles.claimNote}>{activePreset.description}</p>}
      <details open={asset || deployment || filterError ? true : undefined}>
        <summary>Advanced filters</summary>
        <div className={styles.identityFilters} role="group" aria-label="Transfer identity filters">
          <label>
            Asset identity
            <input
              className={styles.searchInput}
              aria-label="Filter by exact asset identity"
              placeholder="Issuer or token address"
              value={asset}
              onChange={(event) => {
                updateFilter("asset", event.target.value);
              }}
            />
          </label>
          <label>
            Deployment revision
            <input
              className={styles.searchInput}
              aria-label="Filter by deployment revision"
              placeholder="Router or revision"
              value={deployment}
              onChange={(event) => {
                updateFilter("deployment", event.target.value);
              }}
            />
          </label>
          {deploymentOptions.length > 0 && (
            <label>
              Choose observed deployment
              <select
                className={styles.searchInput}
                aria-label="Choose observed deployment"
                value={
                  deploymentOptions.some((option) => option.value === validated.filters.deployment)
                    ? (validated.filters.deployment ?? "")
                    : ""
                }
                onChange={(event) => {
                  updateFilter("deployment", event.target.value);
                }}
              >
                <option value="">All deployments on this page</option>
                {deploymentOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.optionLabel}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className={styles.claimNote}>These filters apply to the current page only.</p>
        {(asset || deployment || filterError) && (
          <button type="button" className={styles.readAction} onClick={clearFilters}>
            Clear identity filters
          </button>
        )}
        {filterError && <p role="alert">{filterError}</p>}
      </details>
      {view.kind === "unavailable" && (
        <section className={styles.emptyState} aria-label="Transfer history unavailable">
          <p role="alert">
            {view.message.startsWith("Transfer history is unavailable")
              ? view.message
              : `Transfer history is unavailable. ${view.message}`}
          </p>
          <button
            type="button"
            className={styles.readAction}
            onClick={() => {
              setRetry((value) => value + 1);
            }}
          >
            {view.action}
          </button>
        </section>
      )}
      {view.kind === "loading" && <p role="status">{view.message}</p>}
      {view.kind === "filtered-empty" && (
        <section className={styles.emptyState} role="status">
          <p>{view.message}</p>
          <button type="button" className={styles.readAction} onClick={resetFilters}>
            {view.action}
          </button>
        </section>
      )}
      {view.kind === "unfiltered-empty" && (
        <section className={styles.emptyState} role="status">
          <p>{view.message}</p>
        </section>
      )}
      {refreshing && transfers.length > 0 && (
        <p role="status">Refreshing indexed history before changing pages...</p>
      )}
      {filtersActive && view.kind === "content" && filterTimeWindow && (
        <p className={styles.claimNote} data-filter-summary="time-window">
          Filter summary ({timeMode === "utc" ? "UTC" : "Local"}): {transfers.length}{" "}
          {transfers.length === 1 ? "transfer" : "transfers"} observed {filterTimeWindow}.
        </p>
      )}
      <div className={styles.viewControls}>
        <label className={styles.groupToggle}>
          <input
            type="checkbox"
            checked={groupByDay}
            onChange={(event) => {
              setGroupByDay(event.target.checked);
            }}
          />
          <span>Group by observed day</span>
        </label>
        <div className={styles.timeModeToggle} role="group" aria-label="Timestamp display mode">
          <span className={styles.timeModeLabel}>Timestamps</span>
          <button
            type="button"
            className={styles.readAction}
            aria-pressed={timeMode === "local"}
            onClick={() => {
              setTimeMode("local");
            }}
          >
            Local
          </button>
          <button
            type="button"
            className={styles.readAction}
            aria-pressed={timeMode === "utc"}
            onClick={() => {
              setTimeMode("utc");
            }}
          >
            UTC
          </button>
        </div>
      </div>
      {view.kind === "content" && (
        <TransferList
          transfers={transfers}
          filters={validated.filters}
          groupByDay={groupByDay}
          timeMode={timeMode}
        />
      )}
      <div className={styles.filterControls}>
        <button
          type="button"
          disabled={(offset === 0 && cursorHistory.length === 0) || pending}
          onClick={() => {
            if (cursorHistory.length > 0) {
              setCursor(cursorHistory[cursorHistory.length - 1] ?? null);
              setCursorHistory((history) => history.slice(0, -1));
            } else {
              setOffset((value) => Math.max(0, value - 20));
            }
          }}
        >
          Previous
        </button>
        <span>Page {offset / 20 + cursorHistory.length + 1}</span>
        <button
          type="button"
          disabled={!(response?.hasMore ?? (response?.transfers.length ?? 0) >= 20) || pending}
          onClick={() => {
            if (response?.nextCursor) {
              setCursorHistory((history) => [...history, cursor]);
              setCursor(response.nextCursor);
            } else {
              setOffset((value) => value + 20);
            }
          }}
        >
          Next
        </button>
      </div>
    </Column>
  );
}
