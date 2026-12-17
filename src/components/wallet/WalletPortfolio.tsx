"use client";

import Link from "next/link";
import { ArrowUpRight, Eye, EyeOff, RefreshCw } from "lucide-react";
import { formatUnits } from "@hyperion/protocol";
import { useEffect, useState } from "react";
import type { WalletPortfolioData } from "../../lib/wallet-portfolio";
import { useBalancesHidden } from "../../lib/wallet-balance-visibility";
import {
  announceWalletBridgeDraft,
  bridgeDraftHref,
  isBridgeCompatibleHolding,
} from "../../lib/wallet-bridge-link";
import styles from "./WalletPortfolio.module.css";

const hiddenValue = "••••••";

function formatRefreshedAt(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function WalletPortfolio({
  account,
  onNavigate,
}: {
  account: string;
  onNavigate?: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useBalancesHidden();
  const [state, setState] = useState<{
    account: string;
    resolvedRevision: number | null;
    data: WalletPortfolioData | null;
    error: boolean;
  }>({
    account,
    resolvedRevision: null,
    data: null,
    error: false,
  });
  const current = state.account === account ? state : null;
  const pending = current?.resolvedRevision !== revision;
  const data = current?.data ?? null;
  const hasError = current?.error ?? false;
  const hasValuation = Boolean(
    data && (data.holdings.length === 0 || data.holdings.length > data.unpriced),
  );

  useEffect(() => {
    const controller = new AbortController();
    void import("../../lib/wallet-portfolio")
      .then(({ readWalletPortfolio }) => readWalletPortfolio(account, controller.signal))
      .then((snapshot) => {
        if (!controller.signal.aborted) {
          setState({
            account,
            resolvedRevision: revision,
            data: snapshot,
            error: false,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState((prev) => ({
            account,
            resolvedRevision: revision,
            data: prev.account === account ? prev.data : null,
            error: true,
          }));
        }
      });
    return () => {
      controller.abort();
    };
  }, [account, revision]);

  return (
    <div className={styles.holdings} aria-busy={pending} data-balances-hidden={hidden}>
      <div className={styles.totalRow}>
        <div>
          <p>{data?.unpriced ? "Priced holdings" : "Estimated total"}</p>
          {hasValuation && data ? (
            <strong>
              {hidden ? (
                <span aria-label="Hidden balance">{hiddenValue}</span>
              ) : (
                formatUnits(data.valuedTotal, 7)
              )}{" "}
              <small>testnet USDC</small>
            </strong>
          ) : (
            !pending && <strong>Unavailable</strong>
          )}
        </div>
        <div className={styles.totalActions}>
          <button
            type="button"
            className={styles.visibility}
            aria-pressed={hidden}
            aria-label={hidden ? "Show wallet balances" : "Hide wallet balances"}
            onClick={() => {
              setHidden(!hidden);
            }}
          >
            {hidden ? (
              <Eye size={16} aria-hidden="true" />
            ) : (
              <EyeOff size={16} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className={styles.refresh}
            aria-label="Refresh wallet balances"
            disabled={pending}
            onClick={() => {
              setRevision((currentRevision) => currentRevision + 1);
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {data && (
        <p className={styles.metaNote}>
          Last refreshed{" "}
          <time dateTime={new Date(data.refreshedAt).toISOString()}>
            {formatRefreshedAt(data.refreshedAt)}
          </time>
        </p>
      )}
      {data && (
        <p className={styles.valuationNote}>
          {hasValuation
            ? "Totals are estimated in testnet USDC from available Stellar Testnet quotes as a common reference unit. This estimate is not a claim or guaranteed payout."
            : "Testnet USDC valuation is unavailable because no Stellar Testnet quote is available for these holdings. Any estimated total is for reference only, not a claim or guaranteed payout."}
        </p>
      )}
      {pending && <p role="status">{data ? "Refreshing balances…" : "Loading balances…"}</p>}
      {!pending && hasError && (
        <p role="status">
          {data
            ? "Refresh failed. Showing last known balances."
            : "Balances couldn’t be loaded. Refresh to try again."}
        </p>
      )}
      {hidden && <p role="status">Wallet balances are hidden on this device.</p>}
      {data?.unpriced ? (
        <p>
          {data.unpriced} {data.unpriced === 1 ? "asset has" : "assets have"} no estimate and{" "}
          {data.unpriced === 1 ? "is" : "are"} excluded.
        </p>
      ) : null}
      {data?.holdings.length === 0 && <p>No supported assets in this wallet.</p>}
      {!!data?.holdings.length && (
        <ul className={styles.assets} aria-label="Stellar wallet balances">
          {data.holdings.map(({ asset, balance, value }) => (
            <li key={asset.id} className={styles.asset} data-asset-id={asset.id}>
              <div>
                <strong>{asset.code}</strong>
                {asset.issuer ? (
                  <details className={styles.issuerDisclosure}>
                    <summary>
                      Issuer: {asset.issuer.slice(0, 6)}…{asset.issuer.slice(-4)}
                    </summary>
                    <code>{asset.issuer}</code>
                  </details>
                ) : (
                  <span>Stellar</span>
                )}
              </div>
              <div>
                <strong>
                  {hidden ? (
                    <span aria-label="Hidden balance">{hiddenValue}</span>
                  ) : (
                    formatUnits(balance, 7)
                  )}
                </strong>
                <span>
                  {hidden ? (
                    <span aria-label="Hidden value">{hiddenValue}</span>
                  ) : value === null ? (
                    "Not priced"
                  ) : (
                    `${formatUnits(value, 7)} USDC`
                  )}
                </span>
              </div>
              {isBridgeCompatibleHolding(asset) && (
                <Link
                  className={styles.bridgeLink}
                  href={bridgeDraftHref(asset)}
                  prefetch={false}
                  aria-label={`Bridge ${asset.code}${asset.issuer ? ` issued by ${asset.issuer}` : ""}`}
                  onClick={() => {
                    announceWalletBridgeDraft(asset);
                    onNavigate?.();
                  }}
                >
                  Bridge {asset.code}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
