"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronRight, Copy, Search } from "lucide-react";
import { parseUnits } from "@hyperion/protocol";
import { DESTINATIONS, type BridgeRoute, type DestinationKey } from "../../config/testnet";
import {
  issuerVerificationLabel,
  MAX_CONVERSION_PATHS,
  sortWalletAssets,
  trustlineLabel,
  USDC,
  XLM,
  searchAssets,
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
  const [sortOrder, setSortOrder] = useState<WalletAssetSort>("default");
  const [remote, setRemote] = useState<{
    key: string;
    version: number;
    assets: SourceAsset[];
    error: string | null;
  } | null>(null);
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
  // Canonical rows keep one identity per code and issuer, in either arrival order of search
  // results and wallet holdings. Balances annotate their own row and never create new rows.
  const assets = useMemo(() => canonicalAssetRows(rawAssets, balances), [rawAssets, balances]);
  const visibleAssets = assets.slice(0, pageLimit);
  const hasMore = assets.length > pageLimit;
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
        <p className={styles.listStatus} role="status">
          {!loading && !settledRemote?.error
            ? query.trim()
              ? `${assets.length} matching assets for ${query.trim()}.`
              : "Showing USDC, XLM and wallet assets."
            : ""}
        </p>
        {settledRemote?.error && <p role="alert">{settledRemote.error}</p>}
        {!loading && !settledRemote?.error && assets.length === 0 && (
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
