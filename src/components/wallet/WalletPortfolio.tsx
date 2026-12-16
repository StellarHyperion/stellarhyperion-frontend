"use client";

import Link from "next/link";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { formatUnits } from "@hyperion/protocol";
import { useEffect, useState } from "react";
import type { WalletPortfolioData } from "../../lib/wallet-portfolio";
import {
  announceWalletBridgeDraft,
  bridgeDraftHref,
  isBridgeCompatibleHolding,
} from "../../lib/wallet-bridge-link";
import styles from "./WalletPortfolio.module.css";

export default function WalletPortfolio({
  account,
  onNavigate,
}: {
  account: string;
  onNavigate?: () => void;
}) {
  const [revision, setRevision] = useState(0);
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
    <div className={styles.holdings} aria-busy={pending}>
      <div className={styles.totalRow}>
        <div>
          <p>{data?.unpriced ? "Priced holdings" : "Estimated total"}</p>
          {data && (data.holdings.length === 0 || data.holdings.length > data.unpriced) ? (
            <strong>
              {formatUnits(data.valuedTotal, 7)} <small>testnet USDC</small>
            </strong>
          ) : (
            !pending && <strong>Unavailable</strong>
          )}
        </div>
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
      {pending && <p role="status">{data ? "Refreshing balances…" : "Loading balances…"}</p>}
      {!pending && !data && <p role="status">Balances couldn’t be loaded. Refresh to try again.</p>}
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
            <li key={asset.id} className={styles.asset}>
              <div>
                <strong>{asset.code}</strong>
                <span title={asset.issuer ?? undefined}>
                  {asset.issuer
                    ? `${asset.issuer.slice(0, 6)}…${asset.issuer.slice(-4)}`
                    : "Stellar"}
                </span>
              </div>
              <div>
                <strong>{formatUnits(balance, 7)}</strong>
                <span>{value === null ? "Not priced" : `${formatUnits(value, 7)} USDC`}</span>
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
