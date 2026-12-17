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

export default function WalletPortfolio({
  account,
  onNavigate,
}: {
  account: string;
  onNavigate?: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useBalancesHidden();
  const [response, setResponse] = useState<{
    revision: number;
    data: WalletPortfolioData | null;
  }>();
  const pending = response?.revision !== revision;
  const data = response?.data;

  useEffect(() => {
    const controller = new AbortController();
    void import("../../lib/wallet-portfolio")
      .then(({ readWalletPortfolio }) => readWalletPortfolio(account, controller.signal))
      .then((data) => {
        if (!controller.signal.aborted) setResponse({ revision, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ revision, data: null });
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
          {data && (data.holdings.length === 0 || data.holdings.length > data.unpriced) ? (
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
              setRevision((current) => current + 1);
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {pending && <p role="status">{data ? "Refreshing balances…" : "Loading balances…"}</p>}
      {!pending && !data && <p role="status">Balances couldn’t be loaded. Refresh to try again.</p>}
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
