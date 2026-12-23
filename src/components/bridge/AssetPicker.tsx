"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronRight, Clock3, Copy, Search, Trash2 } from "lucide-react";
import { parseUnits } from "@hyperion/protocol";
import { StrKey } from "@stellar/stellar-sdk";
import { DESTINATIONS, TESTNET, type BridgeRoute, type DestinationKey } from "../../config/testnet";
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

const RECENT_ASSET_HISTORY_LIMIT = 5;
const RECENT_ASSET_HISTORY_KEY = `hyperion.recent-assets.v1:${encodeURIComponent(TESTNET.networkPassphrase)}`;

interface RecentAssetIdentity {
  code: string;
  issuer: string | null;
}

function isRecentAssetIdentity(value: unknown): value is RecentAssetIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const identity = value as Record<string, unknown>;
  if (typeof identity.code !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(identity.code)) return false;
  if (identity.issuer === null) return identity.code === "XLM";
  return typeof identity.issuer === "string" && StrKey.isValidEd25519PublicKey(identity.issuer);
}

function recentAssetFromIdentity(identity: RecentAssetIdentity): SourceAsset {
  return {
    id: identity.issuer ? `${identity.code}:${identity.issuer}` : "native",
    code: identity.code,
    issuer: identity.issuer,
    verification: "local-history",
    trustline: identity.issuer ? "not-checked" : "native",
  };
}

function readRecentAssets(): { assets: SourceAsset[]; error: string | null } {
  try {
    const raw = window.localStorage.getItem(RECENT_ASSET_HISTORY_KEY);
    if (!raw) return { assets: [], error: null };
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== "object" || Array.isArray(stored))
      return { assets: [], error: null };
    const history = stored as Record<string, unknown>;
    if (
      history.version !== 1 ||
      history.network !== TESTNET.networkPassphrase ||
      !Array.isArray(history.assets)
    )
      return { assets: [], error: null };
    const assets: SourceAsset[] = [];
    for (const identity of history.assets) {
      if (!isRecentAssetIdentity(identity)) continue;
      const asset = recentAssetFromIdentity(identity);
      if (!assets.some((recent) => recent.id === asset.id)) assets.push(asset);
      if (assets.length === RECENT_ASSET_HISTORY_LIMIT) break;
    }
    return { assets, error: null };
  } catch {
    return { assets: [], error: "Recent assets could not be loaded from this browser." };
  }
}

function recentIdentityFor(asset: SourceAsset): RecentAssetIdentity | null {
  const identity = { code: asset.code, issuer: asset.issuer };
  if (!isRecentAssetIdentity(identity)) return null;
  const expectedId = identity.issuer ? `${identity.code}:${identity.issuer}` : "native";
  return asset.id === expectedId ? identity : null;
}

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
      <code tabIndex={0} dir="ltr" aria-label={`Full ${label}`}>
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
            dir="ltr"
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
              verification: "local-history",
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
  const [recentAssetsError, setRecentAssetsError] = useState<string | null>(null);
  const [remote, setRemote] = useState<{
    key: string;
    version: number;
    assets: SourceAsset[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const history = readRecentAssets();
    setRecentAssets(history.assets);
    setRecentAssetsError(history.error);
  }, []);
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
  const recentIds = new Set(recentAssets.map((asset) => asset.id));
  const recentChoices = recentAssets.map(
    (asset) => balances.find((balance) => balance.id === asset.id) ?? asset,
  );
  const regularAssets = !query.trim() ? assets.filter((asset) => !recentIds.has(asset.id)) : assets;
  const visibleRegularAssets = regularAssets.slice(0, pageLimit);
  const hasMoreRegularAssets = regularAssets.length > pageLimit;
  const regularAssetsExhausted = !loading && !hasMoreRegularAssets && regularAssets.length > 0;
  const selectAsset = (asset: SourceAsset) => {
    const identity = recentIdentityFor(asset);
    if (identity) {
      const next = [
        recentAssetFromIdentity(identity),
        ...recentAssets.filter((recent) => recent.id !== asset.id),
      ].slice(0, RECENT_ASSET_HISTORY_LIMIT);
      setRecentAssets(next);
      try {
        window.localStorage.setItem(
          RECENT_ASSET_HISTORY_KEY,
          JSON.stringify({
            version: 1,
            network: TESTNET.networkPassphrase,
            assets: next.map(({ code, issuer }) => ({ code, issuer })),
          }),
        );
        setRecentAssetsError(null);
      } catch {
        setRecentAssetsError("Recent assets could not be saved in this browser.");
      }
    }
    onSelect(asset);
    onClose();
  };
  const clearRecentAssets = () => {
    try {
      window.localStorage.removeItem(RECENT_ASSET_HISTORY_KEY);
      setRecentAssets([]);
      setRecentAssetsError(null);
    } catch {
      setRecentAssetsError("Recent asset history could not be cleared from this browser.");
    }
  };
  const renderAsset = (asset: SourceAsset) => {
    const walletAsset = balances.find((balance) => balance.id === asset.id);
    const currentAsset = walletAsset ?? asset;
    const hasLiabilities =
      walletAsset?.sellingLiabilities && parseUnits(walletAsset.sellingLiabilities, 7) > 0n;
    // Native XLM always carries a live protocol reserve, independent of selling
    // liabilities, so its spendable figure is shown whenever it is known.
    const showSpendable = asset.id === XLM.id || hasLiabilities;
    return (
      <div className={styles.assetChoice} key={asset.id}>
        <button
          className={styles.option}
          type="button"
          onClick={() => selectAsset(currentAsset)}
          aria-pressed={selected.id === asset.id}
        >
          <AssetIcon code={asset.code} />
          <span>
            <strong>{asset.code}</strong>
            <small>
              {asset.id === USDC.id ? (
                "Circle USDC"
              ) : asset.issuer ? (
                <bdi dir="ltr">
                  {`${asset.issuer.slice(0, 7)}...${asset.issuer.slice(-7)}`}
                </bdi>
              ) : (
                "Stellar Lumens"
              )}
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
        <details className={styles.issuerDetails}>
          <summary>
            {asset.issuer ? "Inspect issuer and trustline" : "Inspect asset identity"}
          </summary>
          <dl>
            <div>
              <dt>Issuer</dt>
              <dd>
                {currentAsset.issuer ? (
                  <CopyableAddress value={currentAsset.issuer} label="asset issuer" />
                ) : (
                  "None. This is native XLM."
                )}
              </dd>
            </div>
            <div>
              <dt>Issuer source</dt>
              <dd>{issuerVerificationLabel(currentAsset)}</dd>
            </div>
            <div>
              <dt>Trustline</dt>
              <dd>{trustlineLabel(currentAsset)}</dd>
            </div>
            {walletAsset?.balance && (
              <div>
                <dt>Total balance</dt>
                <dd>{walletAsset.balance}</dd>
              </div>
            )}
            {hasLiabilities && walletAsset.sellingLiabilities && (
              <div>
                <dt>Held in open offers</dt>
                <dd>{walletAsset.sellingLiabilities}</dd>
              </div>
            )}
            {asset.id === XLM.id && (
              <div>
                <dt>Minimum reserve</dt>
                <dd>
                  {walletAsset?.nativeMinimumReserve ??
                    "Unavailable; reserve data could not be confirmed."}
                </dd>
              </div>
            )}
            {showSpendable && (
              <div>
                <dt>Spendable estimate</dt>
                <dd>
                  {walletAsset?.available ??
                    "Unavailable; current reserve and fee data could not be confirmed."}
                </dd>
              </div>
            )}
          </dl>
        </details>
      </div>
    );
  };
  return (
    <Dialog title="Choose a token" onClose={onClose}>
      <label className={styles.search}>
        <Search size={17} aria-hidden="true" />
        <input
          aria-label="Search Stellar assets"
          dir="ltr"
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
                      {asset.issuer ? (
                        <bdi dir="ltr">
                          {`${asset.issuer.slice(0, 7)}...${asset.issuer.slice(-7)}`}
                        </bdi>
                      ) : (
                        "Stellar Lumens"
                      )}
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
              : "Showing recent assets, USDC, XLM and wallet assets."}
        </p>
        {recentAssetsError && <p role="alert">{recentAssetsError}</p>}
        {remote?.key === query && remote.version === queryVersion && remote.error && (
          <p role="alert">{remote.error}</p>
        )}
        {!query.trim() && recentChoices.length > 0 && (
          <section className={styles.assetSection} aria-label="Recently selected assets">
            <div className={styles.recentHeading}>
              <p className={styles.label}>Recently selected</p>
              <button type="button" onClick={clearRecentAssets}>
                Clear history
              </button>
            </div>
            {recentChoices.map(renderAsset)}
          </section>
        )}
        {!loading && assets.length === 0 && (
          <p>No matching assets. Try an exact token code or issuer.</p>
        )}
        {!query.trim() && regularAssets.length > 0 && (
          <p className={styles.label}>USDC, XLM and wallet assets</p>
        )}
        {visibleRegularAssets.map(renderAsset)}
        {hasMoreRegularAssets && (
          <button
            type="button"
            onClick={() => {
              setPageLimit((limit) => limit + 25);
            }}
          >
            Load more assets
          </button>
        )}
        {(query.trim() ? exhausted : regularAssetsExhausted) && (
          <p role="status">All matching assets are shown.</p>
        )}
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
  const selectedDestination = DESTINATIONS.find((item) => item.key === chain);
  const cctpAvailable = selectedDestination?.routes.includes(0) ?? false;
  const itsAvailable = selectedDestination?.routes.includes(1) ?? false;
  return (
    <Dialog title="Choose a destination" onClose={onClose}>
      <p className={styles.label}>NETWORK</p>
      <div className={styles.networks}>
        {DESTINATIONS.map((item) => {
          const available = item.routes.includes(0);
          const currentChoice = chain === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={styles.network}
              disabled={!available}
              aria-pressed={currentChoice}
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
                <small>{currentChoice ? "Current choice" : "Alternative"}</small>
                <small>{available ? "Available" : "Unavailable"}</small>
              </span>
              {currentChoice && <Check size={15} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <p className={styles.label}>RECEIVE ASSET AND BRIDGE</p>
      <button
        className={styles.option}
        type="button"
        disabled={!cctpAvailable}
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
          <small>
            {chain === destination && route === 0 ? "Current choice" : "Alternative"}
          </small>
          <small>{cctpAvailable ? "Available" : "Unavailable"}</small>
        </span>
        <ArrowUpRight size={18} aria-hidden="true" />
      </button>
      <button
        className={styles.option}
        type="button"
        disabled={!itsAvailable}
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
          <small>
            {chain === destination && route === 1 ? "Current choice" : "Alternative"}
          </small>
          <small>{itsAvailable ? "Available" : "Unavailable"}</small>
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
