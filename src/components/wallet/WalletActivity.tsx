"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchTransfers } from "../../api";
import { DESTINATIONS, TESTNET } from "../../config/testnet";
import { getEvidenceAwareStage } from "../../lib/evidence";
import { getExplorerUrl, shortenTxHash } from "../../lib/format";
import { parseLocalTransfers, useLocalTransfers } from "../../lib/local-transfers";
import styles from "./WalletPortfolio.module.css";

interface Activity {
  hash: string;
  title: string;
  status: string;
  date?: string;
}
const limit = 8;
const validHash = (hash: unknown): hash is string =>
  typeof hash === "string" && /^[\da-f]{64}$/i.test(hash);
const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

async function readActivity(
  account: string,
  source: "Hyperion" | "Network",
  signal: AbortSignal,
): Promise<Activity[]> {
  if (source === "Hyperion") {
    const response = await fetchTransfers(
      { originChain: "stellar-testnet", sender: account, limit: String(limit) },
      signal,
    );
    return response.transfers
      .filter(({ origin }) => origin.sender === account && validHash(origin.txHash))
      .slice(0, limit)
      .map((transfer) => ({
        hash: transfer.origin.txHash,
        title: `Bridge to ${DESTINATIONS.find(({ key }) => key === transfer.destination.chain)?.name ?? transfer.destination.chain}`,
        status: getEvidenceAwareStage(transfer),
        date: transfer.origin.observedAt,
      }));
  }
  const response = await fetch(
    `${TESTNET.horizonUrl}/accounts/${encodeURIComponent(account)}/transactions?order=desc&limit=${limit}&include_failed=true`,
    { signal },
  );
  if (response.status === 404) return [];
  if (!response.ok) throw new Error("Stellar history unavailable");
  const data = (await response.json()) as { _embedded?: { records?: unknown } } | null;
  if (!Array.isArray(data?._embedded?.records)) throw new Error("Invalid Stellar history");
  return data._embedded.records.slice(0, limit).flatMap((record: unknown) => {
    if (!record || typeof record !== "object") return [];
    const tx = record as Record<string, unknown>;
    if (!validHash(tx.hash) || typeof tx.successful !== "boolean") return [];
    return [
      {
        hash: tx.hash,
        title: tx.source_account === account ? "Submitted transaction" : "Account activity",
        status: tx.successful ? "Successful" : "Failed",
        ...(typeof tx.created_at === "string" && { date: tx.created_at }),
      },
    ];
  });
}

export default function WalletActivity({
  account,
  source,
  onNavigate,
}: {
  account: string;
  source: "Hyperion" | "Network";
  onNavigate: () => void;
}) {
  const local = useLocalTransfers();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; entries: Activity[] | null }>();
  const pending = result?.attempt !== attempt;
  const entries = result?.entries ?? [];
  const hashes = new Set(entries.map(({ hash }) => hash.toLowerCase()));
  const saved =
    source === "Hyperion"
      ? parseLocalTransfers(local).flatMap(({ checkpoint, sourceStatus }) =>
          checkpoint.account === account && !hashes.has(checkpoint.txHash.toLowerCase())
            ? [
                {
                  hash: checkpoint.txHash,
                  title: "Saved bridge transfer",
                  status:
                    sourceStatus === "confirmed"
                      ? "Source confirmed"
                      : sourceStatus === "failed"
                        ? "Source failed"
                        : "Source status unknown",
                },
              ]
            : [],
        )
      : [];
  const activity: Activity[] = [...entries, ...saved].slice(0, limit);

  useEffect(() => {
    const controller = new AbortController();
    void readActivity(account, source, controller.signal).then(
      (entries) => {
        if (!controller.signal.aborted) setResult({ attempt, entries });
      },
      () => {
        if (!controller.signal.aborted) setResult({ attempt, entries: null });
      },
    );
    return () => {
      controller.abort();
    };
  }, [account, source, attempt]);

  return (
    <div className={styles.activity} aria-busy={pending}>
      {pending && <p role="status">Loading activity…</p>}
      {!pending && result.entries === null && (
        <div className={styles.activityError}>
          <p role="status">{source} activity couldn’t be loaded.</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      {!pending && result.entries !== null && !activity.length && (
        <p>
          No recent {source === "Hyperion" ? "Hyperion transfers" : "Stellar Testnet transactions"}.
        </p>
      )}
      {!!activity.length && (
        <ul className={styles.assets} aria-label={`Recent ${source} activity`}>
          {activity.map(({ hash, title, status, date }) => (
            <li key={hash} className={styles.activityRow}>
              {source === "Hyperion" ? (
                <Link href={`/transfers/${hash}`} prefetch={false} onClick={onNavigate}>
                  {title}
                </Link>
              ) : (
                (() => {
                  const txUrl = getExplorerUrl("stellar-testnet", "tx", hash);
                  return txUrl ? (
                    <a href={txUrl} target="_blank" rel="noreferrer">
                      {title}{" "}
                      <span className="mono" dir="ltr">
                        {shortenTxHash(hash)}
                      </span>
                    </a>
                  ) : (
                    <span>
                      {title}{" "}
                      <span className="mono" dir="ltr">
                        {shortenTxHash(hash)}
                      </span>
                    </span>
                  );
                })()
              )}
              <p>
                {status}
                {date && Number.isFinite(Date.parse(date)) && (
                  <>
                    {" "}
                    · <time dateTime={date}>{dateLabel.format(new Date(date))}</time>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {source === "Network" &&
        (() => {
          const accountUrl = getExplorerUrl("stellar-testnet", "address", account);
          return accountUrl ? (
            <a href={accountUrl} target="_blank" rel="noreferrer">
              View account on Stellar Expert
            </a>
          ) : null;
        })()}
    </div>
  );
}
