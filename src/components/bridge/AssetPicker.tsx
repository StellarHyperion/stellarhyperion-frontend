"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronRight, Clock3, Copy, Search, Trash2 } from "lucide-react";
import { parseUnits } from "@hyperion/protocol";
import {
  DESTINATIONS,
  TESTNET,
  type BridgeRoute,
  type DestinationKey,
} from "../../config/testnet";
import {
  issuerVerificationLabel,
  MAX_CONVERSION_PATHS,
  sortWalletAssets,
  trustlineLabel,
  USDC,
  XLM,
  searchAssets,
  stellarAsset,
  type SourceAsset,
  type WalletAssetSort,
} from "../../contracts/assets";
import { errorMessage } from "../../contracts";
import { assetIdentityKey, canonicalAssetRows } from "../../lib/asset-rows";
import styles from "./AssetPicker.module.css";
import { Dialog } from "../common/Dialog";

export function AssetIcon({ code, network = false }: { code: string; network?: boolean }) {
  return (
    <span className={styles.assetIcon} data-asset={code} data-network={network} aria-hidden="true">
      {code === "USDC" ? "$" : code === "XLM" ? "S" : code.slice(0, 2)}
    </span>
  );
}
export function CopyableAddress({ value, label }: { value: string; label: string }) {
  const [copyStatus, setCopyStatus] = useState<{
    value: string;
    state: "copied" | "failed";
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const copy = async () => {
    setCopyStatus(null);
    try {
      const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
      if (!clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await clipboard.writeText(value);
      setCopyStatus({ value, state: "copied" });
    } catch {
      setCopyStatus({ value, state: "failed" });
      // Move focus to the fallback field so keyboard users can select and copy
      // the exact identifier when the Clipboard API is unavailable.
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  };
  const failed = copyStatus?.value === value && copyStatus.state === "failed";
  return (
    <span className={styles.copyAddress}>
      <code tabIndex={0} aria-label={`Full ${label}`}>
        {value}
      </code>
      <button type="button" aria-label={`Copy ${label}`} onClick={() => void copy()}>
        <Copy size={13} aria-hidden="true" />
      </button>
      {copyStatus?.value === value && copyStatus.state === "copied" && (
        <span role="status" aria-live="polite">
          Copied
        </span>
      )}
      {failed && (
        <>
          <span role="alert">Copy failed; select the address to copy it.</span>
          <input
            ref={inputRef}
            type="text"
            readOnly
            value={value}
            aria-label={`Full ${label} (fallback)`}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
        </>
      )}
    </span>
  );
}

const RECENT_ASSET_LIMIT = 5;
const RECENT_ASSETS_KEY = `hyperion.recent-source-assets.v1:${TESTNET.networkPassphrase}`;

function readRecentAssets(): SourceAsset[] {
  const raw = localStorage.getItem(RECENT_ASSETS_KEY);
  if (!raw) return [];
  const saved: unknown = JSON.parse(raw);
  if (
    !saved ||
    typeof saved !== "object" ||
    !("network" in saved) ||
    saved.network !== TESTNET.networkPassphrase ||
    !("identities" in saved) ||
    !Array.isArray(saved.identities)
  )
    return [];

  const assets: SourceAsset[] = [];
  for (const identity of saved.identities) {
    if (!identity || typeof identity !== "object" || !("code" in identity)) continue;
    const code = identity.code;
    const issuer = "issuer" in identity ? identity.issuer : undefined;
    if (typeof code !== "string" || (issuer !== null && typeof issuer !== "string")) continue;
    let asset: SourceAsset;
    if (issuer === null) {
      if (code !== "XLM") continue;
      asset = XLM;
    } else {
      const id = `${code}:${issuer}`;
      asset =
        id === USDC.id
          ? USDC
          : {
              id,
              code,
              issuer,
              verification: "horizon-search",
              trustline: "not-checked",
            };
    }
    try {
      stellarAsset(asset);
    } catch {
      continue;
    }
    if (!assets.some((recent) => recent.id === asset.id)) assets.push(asset);
    if (assets.length === RECENT_ASSET_LIMIT) break;
  }
  return assets;
}

export function SourceAssetPicker({
  selected,
  balances,
  pendingRecovery,
  onSelect,
  onClose,
}: {
  selected: SourceAsset;
  balances: SourceAsset[];
  /** The source asset bound to any unresolved converted-USDC recovery data, if one exists. */
  pendingRecovery?: Pick<SourceAsset, "id" | "code"> | null;
  onSelect: (asset: SourceAsset) => void;
  onClose: () => void;
}) {
  const latestRequest = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const focusedAssetIdentity = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [queryVersion, setQueryVersion] = useState(0);
  const [pageLimit, setPageLimit] = useState(25);
  const [recentAssets, setRecentAssets] = useState<SourceAsset[]>([]);
  const [recentStorageError, setRecentStorageError] = useState<string | null>(null);
  const [remote, setRemote] = useState<{
    key: string;
    version: number;
    assets: SourceAsset[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    try {
      setRecentAssets(readRecentAssets());
    } catch {
      setRecentStorageError("Recent assets could not be loaded from this browser.");
    }
  }, []);
  const rememberAsset = (asset: SourceAsset) => {
    try {
      stellarAsset(asset);
      const next = [
        asset,
        ...recentAssets.filter((recent) => recent.id !== asset.id),
      ].slice(0, RECENT_ASSET_LIMIT);
      localStorage.setItem(
        RECENT_ASSETS_KEY,
        JSON.stringify({
          network: TESTNET.networkPassphrase,
          identities: next.map(({ code, issuer }) => ({ code, issuer })),
        }),
      );
      setRecentAssets(next);
      setRecentStorageError(null);
    } catch {
      setRecentStorageError("Recent assets could not be saved in this browser.");
    }
  };
  const clearRecentAssets = () => {
    try {
      localStorage.removeItem(RECENT_ASSETS_KEY);
      setRecentAssets([]);
      setRecentStorageError(null);
    } catch {
      setRecentStorageError("Recent asset history could not be cleared in this browser.");
    }
  };
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const version = queryVersion;
    const requestId = ++latestRequest.current;
    const timer = setTimeout(() => {
      void searchAssets(query, controller.signal)
        .then((assets) => {
          if (!controller.signal.aborted && requestId === latestRequest.current)
            setRemote({ key: query, version, assets, error: null });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted && requestId === latestRequest.current)
            setRemote({ key: query, version, assets: [], error: errorMessage(error) });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, queryVersion]);
  const settledRemote =
    remote?.key === query && remote.version === queryVersion ? remote : null;
  const loading = !!query.trim() && !settledRemote;
  const defaults = [
    USDC,
    XLM,
    ...sortWalletAssets(
      balances.filter((a) => a.id !== USDC.id && a.id !== XLM.id),
      sortOrder,
    ),
    ...balances.filter((a) => a.id === USDC.id || a.id === XLM.id),
  ].filter((asset, index, all) => all.findIndex((other) => other.id === asset.id) === index);
  const rawAssets = query.trim()
    ? settledRemote?.assets ?? []
    : defaults;
  const assets = useMemo(() => {
    const byIdentity = new Map<string, SourceAsset>();
    for (const asset of rawAssets) {
      const identity = `${asset.code}:${asset.issuer ?? "native"}`;
      if (!byIdentity.has(identity)) byIdentity.set(identity, asset);
    }
    return [...byIdentity.values()];
  }, [rawAssets]);
  const recentIds = new Set(recentAssets.map((asset) => asset.id));
  const defaultAssets = query.trim()
    ? assets
    : assets.filter((asset) => !recentIds.has(asset.id));
  const visibleAssets = defaultAssets.slice(0, pageLimit);
  const hasMore = defaultAssets.length > pageLimit;
  const exhausted = !loading && !hasMore && assets.length > 0;
  useLayoutEffect(() => {
    const identity = focusedAssetIdentity.current;
    if (!identity) return;
    const target = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>("[data-asset-identity]") ?? [],
    ).find((button) => button.dataset.assetIdentity === identity);
    if (target && document.activeElement !== target) target.focus();
  }, [visibleAssets]);
  return (
    <Dialog title="Choose a token" onClose={onClose}>
      <label className={styles.search}>
        <Search size={17} aria-hidden="true" />
        <input
          aria-label="Search Stellar assets"
          autoFocus
          placeholder="Token code or issuer address"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setQueryVersion((version) => version + 1);
          }}
        />
      </label>
      {!query.trim() && (
        <div className={styles.sortControls} role="group" aria-label="Sort wallet assets">
          <span className={styles.sortLabel}>Sort</span>
          {(["default", "alpha", "balance"] as const).map((order) => (
            <button
              key={order}
              type="button"
              className={styles.sortOption}
              aria-pressed={sortOrder === order}
              onClick={() => {
                setSortOrder(order);
              }}
            >
              {order === "default" ? "Default" : order === "alpha" ? "A-Z" : "Balance"}
            </button>
          ))}
        </div>
      )}
      <p className={styles.note}>
        Stellar Testnet. The number on an asset row is its spendable estimate when one is available;
        open-offer liabilities and native XLM reserves can make it lower than the total balance.
        Non-USDC quotes compare up to {MAX_CONVERSION_PATHS} Horizon paths by exact USDC output.
        Only paths matching the asset identity and requested source amount qualify.
      </p>
      {!query.trim() && (recentAssets.length > 0 || recentStorageError) && (
        <section className={styles.recentSection} aria-labelledby="recent-assets-heading">
          <div className={styles.recentHeading}>
            <h3 id="recent-assets-heading">
              <Clock3 size={14} aria-hidden="true" />
              Recently selected
            </h3>
            <button
              className={styles.clearHistory}
              type="button"
              onClick={clearRecentAssets}
            >
              <Trash2 size={14} aria-hidden="true" />
              Clear history
            </button>
          </div>
          {recentStorageError && <p role="alert">{recentStorageError}</p>}
          <div className={styles.recentList}>
            {recentAssets.map((asset) => {
              const identity = balances.find((balance) => balance.id === asset.id) ?? asset;
              return (
                <button
                  className={`${styles.option} ${styles.recentOption}`}
                  key={asset.id}
                  type="button"
                  onClick={() => {
                    rememberAsset(identity);
                    onSelect(identity);
                    onClose();
                  }}
                  aria-pressed={selected.id === asset.id}
                >
                  <AssetIcon code={asset.code} />
                  <span>
                    <strong>{asset.code}</strong>
                    <small>
                      {asset.issuer
                        ? `${asset.issuer.slice(0, 7)}...${asset.issuer.slice(-7)}`
                        : "Stellar Lumens"}
                    </small>
                  </span>
                  {selected.id === asset.id && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {pendingRecovery && pendingRecovery.id !== selected.id && (
        <p className={styles.note} role="note">
          Your pending {pendingRecovery.code} conversion keeps its original account and amount.
          Choosing another token does not change its recovery record or start another conversion.
        </p>
      )}
      <div ref={listRef} className={styles.list} data-asset-list aria-busy={loading}>
        <p className={styles.listStatus} role="status">
          {loading
            ? "Searching Stellar assets..."
            : query.trim()
              ? `${assets.length} matching assets for ${query.trim()}.`
              : "Showing USDC, XLM and wallet assets."}
        </p>
        {remote?.key === query && remote.version === queryVersion && remote.error && (
          <p role="alert">{remote.error}</p>
        )}
        {!loading && assets.length === 0 && (query.trim() || recentAssets.length === 0) && (
          <p>No matching assets. Try an exact token code or issuer.</p>
        )}
        {visibleAssets.map(({ asset, walletAsset }) => {
          const currentAsset = walletAsset ?? asset;
          const hasLiabilities =
            walletAsset?.sellingLiabilities && parseUnits(walletAsset.sellingLiabilities, 7) > 0n;
          // Native XLM always carries a live protocol reserve, independent of selling
          // liabilities, so its spendable figure is shown whenever it is known.
          const showSpendable = asset.id === XLM.id || hasLiabilities;
          return (
            <div className={styles.assetChoice} key={assetIdentityKey(asset)}>
              <button
                className={styles.option}
                type="button"
                data-asset-identity={asset.id}
                onFocus={() => {
                  focusedAssetIdentity.current = asset.id;
                }}
                onBlur={(event) => {
                  const list = event.currentTarget.closest("[data-asset-list]");
                  if (!list?.contains(event.relatedTarget as Node | null))
                    focusedAssetIdentity.current = null;
                }}
                onClick={() => {
                  rememberAsset(currentAsset);
                  onSelect(currentAsset);
                  onClose();
                }}
                aria-pressed={selected.id === asset.id}
              >
                <AssetIcon code={asset.code} />
                <span>
                  <strong>{asset.code}</strong>
                  <small>
                    {asset.id === USDC.id
                      ? "Circle USDC"
                      : asset.issuer
                        ? `${asset.issuer.slice(0, 7)}...${asset.issuer.slice(-7)}`
                        : "Stellar Lumens"}
                  </small>
                </span>
                <span className={styles.balance}>
                  {walletAsset
                    ? showSpendable
                      ? (walletAsset.available ?? "Spendable unavailable")
                      : walletAsset.balance
                    : undefined}
                  {selected.id === asset.id && <Check size={16} aria-hidden="true" />}
                </span>
              </button>
              <button
                className={styles.identityTrigger}
                type="button"
                onClick={() =>
                  setInspected({
                    asset: currentAsset,
                    hasLiabilities: !!hasLiabilities,
                    showSpendable,
                  })
                }
              >
                {asset.issuer ? "Inspect issuer and trustline" : "Inspect asset identity"}
              </button>
            </div>
          );
        })}
        {hasMore && (
          <button
            type="button"
            onClick={() => {
              setPageLimit((limit) => limit + 25);
            }}
          >
            Load more assets
          </button>
        )}
        {exhausted && <p role="status">All matching assets are shown.</p>}
      </div>
      <p className={styles.note}>
        Token symbols can repeat. Verify the issuer before choosing an asset. Testnet tokens have no
        cash value.
      </p>
      {inspected && (
        <Dialog
          title={`Inspect ${inspected.asset.code} identity`}
          onClose={() => setInspected(null)}
        >
          <dl className={styles.identityFields}>
            <div>
              <dt>Issuer</dt>
              <dd>
                {inspected.asset.issuer ? (
                  <CopyableAddress value={inspected.asset.issuer} label="asset issuer" />
                ) : (
                  "None. This is native XLM."
                )}
              </dd>
            </div>
            <div>
              <dt>Issuer source</dt>
              <dd>{issuerVerificationLabel(inspected.asset)}</dd>
            </div>
            <div>
              <dt>Trustline</dt>
              <dd>{trustlineLabel(inspected.asset)}</dd>
            </div>
            {inspected.asset.balance && (
              <div>
                <dt>Total balance</dt>
                <dd>{inspected.asset.balance}</dd>
              </div>
            )}
            {inspected.hasLiabilities && inspected.asset.sellingLiabilities && (
              <div>
                <dt>Held in open offers</dt>
                <dd>{inspected.asset.sellingLiabilities}</dd>
              </div>
            )}
            {inspected.asset.id === XLM.id && (
              <div>
                <dt>Minimum reserve</dt>
                <dd>
                  {inspected.asset.nativeMinimumReserve ??
                    "Unavailable; reserve data could not be confirmed."}
                </dd>
              </div>
            )}
            {inspected.showSpendable && (
              <div>
                <dt>Spendable estimate</dt>
                <dd>
                  {inspected.asset.available ??
                    "Unavailable; current reserve and fee data could not be confirmed."}
                </dd>
              </div>
            )}
          </dl>
        </Dialog>
      )}
    </Dialog>
  );
}
export function DestinationPicker({
  destination,
  route,
  onSelect,
  onClose,
}: {
  destination: DestinationKey;
  route: BridgeRoute;
  onSelect: (destination: DestinationKey, route: BridgeRoute) => void;
  onClose: () => void;
}) {
  const [chain, setChain] = useState(destination);
  return (
    <Dialog title="Choose a destination" onClose={onClose}>
      <p className={styles.label}>NETWORK</p>
      <div className={styles.networks}>
        {DESTINATIONS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={styles.network}
            disabled={!item.routes.includes(0)}
            aria-pressed={chain === item.key}
            onClick={() => {
              setChain(item.key);
            }}
          >
            <AssetIcon
              code={item.key === "sepolia" ? "ETH" : item.key === "base-sepolia" ? "BA" : "AR"}
              network
            />
            <span>
              {item.name}
              <small>Testnet</small>
            </span>
            {chain === item.key && <Check size={15} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <p className={styles.label}>RECEIVE ASSET AND BRIDGE</p>
      <button
        className={styles.option}
        type="button"
        onClick={() => {
          onSelect(chain, 0);
          onClose();
        }}
        aria-pressed={chain === destination && route === 0}
      >
        <AssetIcon code="USDC" />
        <span>
          <strong>USDC</strong>
          <small>Circle CCTP delivers native USDC, distinct from ITS</small>
        </span>
        <ArrowUpRight size={18} aria-hidden="true" />
      </button>
      <button
        className={styles.option}
        type="button"
        disabled={!DESTINATIONS.find((item) => item.key === chain)?.routes.includes(1)}
        onClick={() => {
          onSelect(chain, 1);
          onClose();
        }}
        aria-pressed={chain === destination && route === 1}
      >
        <AssetIcon code="USDC" />
        <span>
          <strong>USDC (ITS)</strong>
          <small>
            {chain === "sepolia"
              ? "Axelar ITS representation, distinct from native Circle USDC"
              : "Axelar ITS is configured for Sepolia"}
          </small>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      <p className={styles.note}>
        Only independently verified testnet lanes are offered. Route availability and receiving
        contracts are checked again before you can sign.
      </p>
    </Dialog>
  );
}
export function ReviewDialog({
  children,
  footer,
  onClose,
}: {
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog title="Review your transfer" footer={footer} onClose={onClose}>
      {children}
    </Dialog>
  );
}
