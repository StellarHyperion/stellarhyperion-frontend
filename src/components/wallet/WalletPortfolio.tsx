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
const OFFLINE_ERROR_MESSAGE =
  "Network unavailable while offline. Check your connection and retry.";
const NETWORK_ERROR_MESSAGE =
  "Network unavailable. Wallet balances couldn't be loaded.";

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
  const [offline, setOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
  );
  const [response, setResponse] = useState<{
    account: string;
    revision: number;
    data: WalletPortfolioData | null;
    error: string | null;
    repeatFailure: boolean;
  }>();
  const activeResponse = response?.account === account ? response : undefined;
  const pending = activeResponse?.revision !== revision;
  const data = activeResponse?.data ?? null;
  const error = activeResponse?.error ?? null;
  const repeatFailure = activeResponse?.repeatFailure ?? false;

  useEffect(() => {
    const syncNetworkState = () => {
      setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    };
    window.addEventListener("online", syncNetworkState);
    window.addEventListener("offline", syncNetworkState);
    return () => {
      window.removeEventListener("online", syncNetworkState);
      window.removeEventListener("offline", syncNetworkState);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void import("../../lib/wallet-portfolio")
      .then(({ readWalletPortfolio }) => readWalletPortfolio(account, controller.signal))
      .then((nextData) => {
        if (!controller.signal.aborted) {
          setResponse({
            account,
            revision,
            data: nextData,
            error: null,
            repeatFailure: false,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          const message =
            typeof navigator !== "undefined" && navigator.onLine === false
              ? OFFLINE_ERROR_MESSAGE
              : NETWORK_ERROR_MESSAGE;
          setResponse((previous) => {
            const sameAccount = previous?.account === account;
            return {
              account,
              revision,
              data: sameAccount ? previous.data : null,
              error: message,
              repeatFailure: sameAccount && previous.error === message,
            };
          });
        }
      });
    return () => {
      controller.abort();
    };
  }, [account, revision]);

  const retry = () => {
    if (pending) return;
    if (offline && error === OFFLINE_ERROR_MESSAGE) return;
    setRevision((current) => current + 1);
  };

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
                <bdi dir="ltr">{formatUnits(data.valuedTotal, 7)}</bdi>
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
            onClick={retry}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {pending && (
        <p role={error ? undefined : "status"}>
          {data ? "Refreshing balances…" : "Loading balances…"}
        </p>
      )}
      {!pending && error && (
        <div className={styles.activityError}>
          <p role={repeatFailure ? undefined : "status"}>{error}</p>
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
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
                      Issuer:{" "}
                      <bdi dir="ltr">
                        {asset.issuer.slice(0, 6)}…{asset.issuer.slice(-4)}
                      </bdi>
                    </summary>
                    <code dir="ltr">{asset.issuer}</code>
                  </details>
                ) : (
                  <span>Stellar</span>
                )}
              </div>
              <div>
                <strong dir="ltr">
                  {hidden ? (
                    <span aria-label="Hidden balance">{hiddenValue}</span>
                  ) : (
                    formatUnits(balance, 7)
                  )}
                </strong>
                <span dir="ltr">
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
