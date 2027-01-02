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
import { summarizeActivityFilters } from "../../lib/activity-filter-summary";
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
  /** Message announced to assistive technology after a page change finishes. */
  const [announcement, setAnnouncement] = useState("");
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
  const filterSummary = summarizeActivityFilters({
    search,
    asset: validated.filters.asset,
    deployment: validated.filters.deployment,
    preset: activePreset?.key,
    count: filtersActive ? undefined : (response?.count ?? transfers.length),
    emptyNoun: filtersActive ? "transfer" : "record",
  });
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
        const nextTransfers =
          historyResult.status === "fulfilled"
            ? historyResult.value.transfers.filter(
                (record) => !address || record.origin.sender === address,
              )
            : [];
        if (pagingMove.current) {
          const previous = previousCount.current;
          pagingMove.current = false;
          if (historyResult.status === "rejected") {
            // A failed load keeps the rows on screen and must not claim a change.
            setAnnouncement("Could not load the next page. The list was not changed.");
          } else if (nextTransfers.length === 0 && previous > 0) {
            // The page at the end of the history came back empty.
            setAnnouncement("No more transfers to load");
          } else {
            // The list shows the page that just loaded; report its size rather than
            // implying rows were appended to the previous page.
            setAnnouncement(
              nextTransfers.length === 1
                ? "1 transfer shown"
                : `${nextTransfers.length} transfers shown`,
            );
          }
        }
        previousCount.current = nextTransfers.length;
        setSnapshot({
          scope,
          response:
            historyResult.status === "fulfilled"
              ? { ...historyResult.value, transfers: nextTransfers }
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
  // Rows shown before the page request in flight started, used to recognise an empty
  // final page instead of mistaking it for a load failure.
  const previousCount = useRef(0);
  // Whether the in-flight request is a page move, set by the paging controls so a
  // filter or search change is never announced as a page load.
  const pagingMove = useRef(false);
  const pending = loading || refreshing || current === null;

  // Which paging control holds keyboard focus, kept across the re-render that a page
  // change causes so focus never drops to the top of the page.
  const pagingFocus = useRef<"previous" | "next" | null>(null);
  const previousButtonRef = useRef<HTMLButtonElement | null>(null);
  const nextButtonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const target =
      pagingFocus.current === "previous"
        ? previousButtonRef.current
        : pagingFocus.current === "next"
          ? nextButtonRef.current
          : null;
    if (target && target !== document.activeElement) target.focus({ preventScroll: true });
  }, [pending, transfers.length]);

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
  /**
   * Writes identity filters to the URL in one step and mirrors the resulting identities
   * into the controlled inputs, so a single entry can never leave a control or the filter
   * summary describing a filter the URL no longer carries.
   */
  const setIdentityFilters = (
    next: {
      asset?: string;
      deployment?: string;
    },
    nextPresetKey?: string,
  ): string | null => {
    const result = validateTransferFilters({
      asset: next.asset ?? asset,
      deployment: next.deployment ?? deployment,
    });
    if (result.error) return result.error;
    const assetIdentity = result.filters.asset ?? "";
    const deploymentIdentity = result.filters.deployment ?? "";
    const params = new URLSearchParams(window.location.search);
    if (assetIdentity) params.set("asset", assetIdentity);
    else params.delete("asset");
    if (deploymentIdentity) params.set("deployment", deploymentIdentity);
    else params.delete("deployment");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    // Read the query just written rather than the location, since the browser may
    // not have flushed the new entry by the time this handler continues.
    const parsed = readTransferFilters(query);
    if (parsed.error) return parsed.error;
    const presetResult = readActivityFilterPreset(query);
    if (presetResult.error) return presetResult.error;
    // The URL is authoritative for identity filters and presets: reset the page-local
    // inputs from what it now says instead of merging with whatever was typed before.
    const presetFilters = presetResult.preset?.filters ?? {};
    setAsset(parsed.filters.asset ?? presetFilters.asset ?? "");
    setDeployment(parsed.filters.deployment ?? presetFilters.deployment ?? "");
    setPreset(presetResult.preset?.key ?? nextPresetKey ?? "");
    setSearch("");
    setOffset(0);
    setCursor(null);
    setCursorHistory([]);
    return null;
  };
  const selectPreset = (key: ActivityFilterPresetKey | null) => {
    const next = key ? findActivityFilterPreset(key) : null;
    const clearingPresetFilters =
      !next &&
      activePreset !== null &&
      activePreset.filters.asset === asset &&
      activePreset.filters.deployment === deployment;
    const error = setIdentityFilters(
      {
        asset: next?.filters.asset ?? (clearingPresetFilters ? "" : asset),
        deployment: next?.filters.deployment ?? (clearingPresetFilters ? "" : deployment),
      },
      next?.key ?? "",
    );
    if (error) return;
    setPreset(next?.key ?? "");
    setUrlError(null);
    setOffset(0);
    setCursor(null);
    setCursorHistory([]);
    const params = new URLSearchParams(window.location.search);
    if (next) params.set("preset", next.key);
    else params.delete("preset");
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
  /** Removes one identity filter from the URL, leaving the other filter and preset intact. */
  const removeFilter = (field: "asset" | "deployment") => {
    const error = setIdentityFilters(
      {
        asset: field === "deployment" ? asset : "",
        deployment: field === "asset" ? deployment : "",
      },
      activePreset?.key ?? "",
    );
    if (error) return;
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
  /** Starts a page move and remembers it so the finished request can be reported. */
  const movePage = (direction: "previous" | "next") => {
    pagingFocus.current = direction;
    pagingMove.current = direction === "next";
    if (direction === "previous") {
      if (cursorHistory.length > 0) {
        setCursor(cursorHistory[cursorHistory.length - 1] ?? null);
        setCursorHistory((history) => history.slice(0, -1));
      } else {
        setOffset((value) => Math.max(0, value - 20));
      }
      return;
    }
    if (response?.nextCursor) {
      setCursorHistory((history) => [...history, cursor]);
      setCursor(response.nextCursor);
    } else {
      setOffset((value) => value + 20);
    }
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
                  <bdi dir="ltr">{reference.checkpoint.txHash}</bdi>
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
        dir="ltr"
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
          {asset !== "" && (
            <p className={styles.claimNote}>
              Asset filter active: {asset}.{" "}
              <button
                type="button"
                className={styles.readAction}
                onClick={() => {
                  removeFilter("asset");
                }}
              >
                Remove asset filter
              </button>
            </p>
          )}
          {deployment !== "" && (
            <p className={styles.claimNote}>
              Deployment filter active: {deployment}.{" "}
              <button
                type="button"
                className={styles.readAction}
                onClick={() => {
                  removeFilter("deployment");
                }}
              >
                Remove deployment filter
              </button>
            </p>
          )}
          <label className={styles.identityFilterLabel}>
            Asset identity
            <input
              className={styles.searchInput}
              dir="ltr"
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
              dir="ltr"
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
      {filterSummary && (
        <p className={styles.claimNote} data-filter-summary="active">
          {filterSummary}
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
          ref={previousButtonRef}
          type="button"
          disabled={(offset === 0 && cursorHistory.length === 0) || pending}
          onClick={() => {
            movePage("previous");
          }}
        >
          Previous
        </button>
        <span>Page {offset / 20 + cursorHistory.length + 1}</span>
        <button
          ref={nextButtonRef}
          type="button"
          disabled={!(response?.hasMore ?? (response?.transfers.length ?? 0) >= 20) || pending}
          onClick={() => {
            movePage("next");
          }}
        >
          Next
        </button>
      </div>
      <p role="status" aria-live="polite" className={styles.claimNote}>
        {announcement}
      </p>
    </Column>
  );
}
