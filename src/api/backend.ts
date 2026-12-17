import { parseTransferProof, type TransferProof } from "../lib/transfer-proof";

import { TESTNET, destinationFor } from "../config/testnet";
import type { LocalTransferReference } from "../lib/local-transfers";
/**
 * Backend REST API client for Hyperion transfer tracking and claims.
 *
 * Communicates with the Fastify backend endpoints:
 * - GET /v1/transfers
 * - GET /v1/transfers/by-tx/:txHash
 *
 * Reports indexer failures explicitly. Transfer execution uses Stellar RPC directly.
 */

export type TransferLifecycleStage =
  | "initiated"
  | "attesting"
  | "attested"
  | "delivering"
  | "delivered"
  | "parked"
  | "settled"
  | "failed";

export interface ProofRevision {
  readonly status: "valid" | "reconciled" | "invalidated";
  readonly previousTxHash: string | null;
  readonly replacementTxHash: string | null;
  readonly reason: string | null;
}

export interface FormattedTransfer {
  readonly id: string;
  readonly stage: TransferLifecycleStage;
  readonly route: number;
  readonly origin: {
    readonly chain: string;
    readonly nonce: string;
    readonly sender: string;
    readonly token: string;
    /** Optional deployment identity supplied by newer indexer contracts. */
    readonly router?: string | null;
    readonly revision?: string | null;
    readonly symbol?: string | null;
    readonly decimals?: number | null;
    readonly grossAmount: string;
    readonly fee: string;
    readonly netAmount: string;
    readonly block: string;
    readonly txHash: string;
    readonly observedAt: string;
  };
  readonly destination: {
    readonly token?: string | null;
    readonly representation?: string | null;
    readonly amount?: string | null;
    readonly symbol?: string | null;
    readonly decimals?: number | null;
    readonly chain: string;
    readonly recipient: string;
    readonly delivered: boolean;
    readonly block: string | null;
    readonly txHash: string | null;
    readonly deliveredAt: string | null;
  };
  readonly rail: {
    readonly status: string | null;
    readonly railStatus: string | null;
    readonly reference: string | null;
    readonly attestedAt: string | null;
    readonly lastError: string | null;
  } | null;
  readonly claim: {
    /** Indexer-reported claim data; recovery verifies claim and custody directly on chain. */
    readonly id: string;
    readonly settled: boolean;
    /** Claims without provenance remain visible but are not linked to supported on-chain recovery. */
    readonly deployment?: {
      readonly chain: string;
      readonly router: string;
      readonly revision: string;
    } | null;
  } | null;
  readonly proofRevision?: ProofRevision | null;
}

export interface TransfersResponse {
  readonly transfers: readonly FormattedTransfer[];
  readonly limit: number;
  readonly offset: number;
  readonly count: number;
  /** Keyset pagination fields are optional while older indexers still return offsets. */
  readonly cursor?: string | null;
  readonly nextCursor?: string | null;
  readonly previousCursor?: string | null;
  readonly hasMore?: boolean;
  /** Optional until the backend implements scoped historical coverage metadata. */
  readonly coverage?: TransferCoverage;
}

export interface TransferCoverage {
  readonly complete?: boolean;
  readonly oldestObservedAt?: string | null;
  readonly newestObservedAt?: string | null;
  readonly reason?: string | null;
}

export interface IndexerCursor {
  readonly chain: string;
  readonly block: string;
  readonly hash: string | null;
  readonly updatedAt: string;
}

export interface IndexerMetrics {
  readonly service: string;
  readonly network: string;
  readonly uptimeSeconds: number;
  readonly transfers: {
    readonly totalOutbound: number;
    readonly totalInbound: number;
  };
  readonly claims: {
    readonly total: number;
    readonly settled: number;
    readonly unsettled: number;
  };
  readonly railAttestations: Readonly<Record<string, number>>;
  readonly cursors: readonly IndexerCursor[];
}

const STALE_AFTER_MS = 10 * 60 * 1000;
export type CursorFreshness = "fresh" | "delayed" | "stale" | "unknown";

export function cursorFreshness(cursor: IndexerCursor | null, now = Date.now()): CursorFreshness {
  if (!cursor) return "unknown";
  const updatedAt = Date.parse(cursor.updatedAt);
  if (!Number.isFinite(updatedAt)) return "unknown";
  const age = Math.max(0, now - updatedAt);
  if (age <= STALE_AFTER_MS) return "fresh";
  if (age <= STALE_AFTER_MS * 3) return "delayed";
  return "stale";
}

export interface FormattedClaim {
  readonly id: string;
  readonly chain: string;
  readonly claimId: string;
  readonly recipient: string;
  readonly token: string;
  readonly amount: string;
  readonly route: number;
  readonly sourceChain: string;
  readonly sourceNonce: string;
  readonly settled: boolean;
  readonly createdAt: string;
  readonly observedAt: string;
}

export interface ClaimsResponse {
  readonly claims: readonly FormattedClaim[];
  readonly limit: number;
  readonly offset: number;
  readonly count: number;
}

export interface ClaimsQuery {
  readonly chain?: string;
  readonly recipient?: string;
  readonly settled?: string;
  readonly limit?: string;
  readonly offset?: string;
}

/** Normalize the current response and the original `data`-array response.
 * Missing optional evidence stays null; it is never inferred from another field.
 */
export function normalizeTransfersResponse(value: unknown): TransfersResponse {
  if (!value || typeof value !== "object")
    throw new Error("The transfer indexer returned invalid data.");
  const input = value as Record<string, unknown>;
  const rows = Array.isArray(input.transfers) ? input.transfers : input.data;
  if (!Array.isArray(rows)) throw new Error("The transfer indexer returned invalid data.");
  const transfers = rows.map((row) => {
    if (!row || typeof row !== "object")
      throw new Error("The transfer indexer returned an invalid record.");
    const transfer = row as Record<string, unknown>;
    const origin = transfer.origin;
    const destination = transfer.destination;
    if (!origin || typeof origin !== "object" || !destination || typeof destination !== "object")
      throw new Error("The transfer indexer returned an incomplete record.");
    return {
      ...transfer,
      origin: {
        ...origin,
        symbol: (origin as Record<string, unknown>).symbol ?? null,
        decimals: (origin as Record<string, unknown>).decimals ?? null,
      },
      destination: {
        ...destination,
        token: (destination as Record<string, unknown>).token ?? null,
        amount: (destination as Record<string, unknown>).amount ?? null,
        symbol: (destination as Record<string, unknown>).symbol ?? null,
        decimals: (destination as Record<string, unknown>).decimals ?? null,
        block: (destination as Record<string, unknown>).block ?? null,
        txHash: (destination as Record<string, unknown>).txHash ?? null,
        deliveredAt: (destination as Record<string, unknown>).deliveredAt ?? null,
      },
      rail: transfer.rail ?? null,
      claim: transfer.claim ?? null,
    } as FormattedTransfer;
  });
  return {
    ...input,
    transfers,
    limit: typeof input.limit === "number" ? input.limit : transfers.length,
    offset: typeof input.offset === "number" ? input.offset : 0,
    count: typeof input.count === "number" ? input.count : transfers.length,
    ...(input.coverage ? { coverage: input.coverage } : {}),
  };
}

export interface TransfersQuery {
  readonly originChain?: string;
  readonly destinationChain?: string;
  readonly route?: string;
  readonly sender?: string;
  readonly recipient?: string;
  readonly limit?: string;
  readonly offset?: string;
  readonly cursor?: string;
  readonly search?: string;
}

export interface TransferFilters {
  readonly asset?: string;
  readonly deployment?: string;
}

export function filterTransfers(
  transfers: readonly FormattedTransfer[],
  filters: TransferFilters,
): readonly FormattedTransfer[] {
  const asset = filters.asset?.trim();
  const deployment = filters.deployment?.trim();
  return transfers.filter((transfer) => {
    const assetMatches =
      !asset ||
      [transfer.origin.token, transfer.destination.token]
        .filter((value): value is string => Boolean(value))
        .some((value) =>
          /^0x/i.test(value) ? value.toLowerCase() === asset.toLowerCase() : value === asset,
        );
    const deploymentMatches =
      !deployment ||
      [transfer.origin.router, transfer.origin.revision]
        .filter((value): value is string => Boolean(value))
        .some((value) =>
          /^0x/i.test(value) || /^[0-9a-f]{64}$/i.test(value)
            ? value.toLowerCase() === deployment.toLowerCase()
            : value === deployment,
        );
    return assetMatches && deploymentMatches;
  });
}

export interface TransferRequestOptions {
  readonly signal?: AbortSignal;
}

export interface RailTransitionEvent {
  readonly transferId: string;
  readonly historyId: string;
  readonly oldStatus: string | null;
  readonly newStatus: string | null;
  readonly reason: string | null;
  readonly railStatus: string | null;
  readonly evidenceReference: string | null;
  readonly observedAt: string;
}

export type TransferActivityTransport =
  "connecting" | "live" | "reconnecting" | "resyncing" | "polling" | "complete" | "not-found";

export interface TransferActivityCallbacks {
  readonly onUpdate: (transfer: FormattedTransfer) => void;
  readonly onTransition: (transition: RailTransitionEvent) => void;
  readonly onTransport: (transport: TransferActivityTransport) => void;
  readonly onError?: (error: Error) => void;
}

export interface TransferActivityOptions {
  /** Browser-native EventSource reconnects with Last-Event-ID and supports cross-origin GET. */
  readonly eventSourceFactory?: (url: string) => EventSource;
  readonly maxReconnects?: number;
  readonly closedState?: number;
  readonly reconnectDelayMs?: (attempt: number) => number;
  readonly schedule?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly cancelSchedule?: (timer: ReturnType<typeof setTimeout>) => void;
}

interface CachedResponse {
  readonly etag: string;
  readonly value: unknown;
}

const responseCache = new Map<string, CachedResponse>();

class IndexerHttpError extends Error {
  constructor(readonly status: number) {
    super(`The transfer indexer returned HTTP ${status}. No sample records are shown.`);
  }
}

export function getRouteName(route: number): string {
  switch (route) {
    case 0:
      return "CCTP";
    case 1:
      return "Axelar ITS";
    case 2:
      return "Axelar GMP";
    case 3:
      return "Allbridge";
    default:
      return `Route ${route}`;
  }
}

function getApiBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_HYPERION_API_URL ??
    process.env.NEXT_PUBLIC_HYPERION_INDEXER_URL ??
    ""
  ).replace(/\/$/, "");
}

function request<T>(
  path: string,
  notFoundIsNull?: false,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<T>;
function request<T>(
  path: string,
  notFoundIsNull: true,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<T | null>;
async function request<T>(
  path: string,
  notFoundIsNull = false,
  options?: AbortSignal | TransferRequestOptions,
): Promise<T | null> {
  const signal =
    options && "signal" in options ? options.signal : (options as AbortSignal | undefined);
  const base = getApiBaseUrl();
  if (!base) throw new Error("Transfer history is unavailable: no indexer is configured.");
  const url = `${base}${path}`;
  const cached = responseCache.get(url);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (cached) headers["If-None-Match"] = cached.etag;
  let response: Response;
  try {
    response = await fetch(url, {
      headers,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new Error(
      "The transfer indexer is unreachable. On-chain transfers and claims still work.",
    );
  }
  if (response.status === 304 && cached) return cached.value as T;
  if (response.status === 404 && notFoundIsNull) {
    responseCache.delete(url);
    return null;
  }
  if (!response.ok) {
    if (response.status === 409) responseCache.delete(url);
    throw new IndexerHttpError(response.status);
  }
  const value = (await response.json()) as T;
  const etag = response.headers.get("ETag");
  if (etag) responseCache.set(url, { etag, value });
  else responseCache.delete(url);
  return value;
}

function params(query?: object): string {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {}))
    if (value !== undefined && value !== "") values.set(key, String(value));
  const encoded = values.toString();
  return encoded ? `?${encoded}` : "";
}
export async function fetchTransfers(
  query?: TransfersQuery,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<TransfersResponse> {
  return normalizeTransfersResponse(
    await request<unknown>(`/v1/transfers${params(query)}`, false, signal),
  );
}
export async function fetchClaims(query?: ClaimsQuery): Promise<ClaimsResponse> {
  return await request<ClaimsResponse>(`/v1/claims${params(query)}`);
}

export async function fetchIndexerMetrics(
  signal?: AbortSignal | TransferRequestOptions,
): Promise<IndexerMetrics> {
  return await request<IndexerMetrics>("/v1/metrics", false, signal);
}

export async function fetchTransferByTx(
  hash: string,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<FormattedTransfer | null> {
  if (!/^[0-9a-f]{64}$/i.test(hash))
    throw new Error("Enter a 64-character Stellar transaction hash.");
  const canonicalHash = hash.toLowerCase();
  try {
    const transfer = await request<FormattedTransfer>(
      `/v1/transfers/by-tx/${canonicalHash}`,
      true,
      signal,
    );
    const source = transfer?.origin;
    if (
      transfer !== null &&
      (source?.chain !== "stellar-testnet" ||
        typeof source.txHash !== "string" ||
        source.txHash.toLowerCase() !== canonicalHash)
    ) {
      throw new Error("The indexed record is not the requested Stellar source transaction.");
    }
    return transfer;
  } catch (cause) {
    if (cause instanceof IndexerHttpError && cause.status === 409)
      throw new Error("Multiple indexed records match this transaction. Check transfer history.");
    throw cause;
  }
}

const TRANSFER_ID_PATTERN = /^[1-9][0-9]{0,18}$/;
const MAX_TRANSFER_ID = 9223372036854775807n;

function normalizeTransferRecord(value: unknown, expectedId: string): FormattedTransfer {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("The transfer indexer returned an invalid record.");
  const record = value as Record<string, unknown>;
  if (record.id !== expectedId)
    throw new Error("The transfer indexer returned a different transfer record.");
  const transfer = normalizeTransfersResponse({ transfers: [record] }).transfers[0];
  if (
    !transfer ||
    !TRANSFER_ID_PATTERN.test(transfer.id) ||
    !Number.isInteger(transfer.route) ||
    ![0, 1, 2, 3].includes(transfer.route) ||
    !/^(initiated|attesting|attested|delivering|delivered|parked|settled|failed)$/.test(
      transfer.stage,
    ) ||
    ![transfer.origin.grossAmount, transfer.origin.fee, transfer.origin.netAmount].every((amount) =>
      /^(0|[1-9][0-9]*)$/.test(amount),
    ) ||
    typeof transfer.destination.delivered !== "boolean"
  )
    throw new Error("The transfer indexer returned an incomplete record.");
  if (
    transfer.destination.amount !== undefined &&
    transfer.destination.amount !== null &&
    !/^(0|[1-9][0-9]*)$/.test(transfer.destination.amount)
  )
    throw new Error("The transfer indexer returned an invalid destination amount.");
  return transfer;
}

/** Reads a single transfer by its exact decimal-string backend identifier. */
export async function fetchTransferById(
  id: string,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<FormattedTransfer | null> {
  if (!TRANSFER_ID_PATTERN.test(id) || BigInt(id) > MAX_TRANSFER_ID)
    throw new Error("The transfer indexer returned an invalid transfer identifier.");
  const value = await request<unknown>(`/v1/transfers/${encodeURIComponent(id)}`, true, signal);
  return value === null ? null : normalizeTransferRecord(value, id);
}

function isFinalizedTransfer(transfer: FormattedTransfer): boolean {
  return (
    transfer.destination.delivered || transfer.stage === "delivered" || transfer.stage === "settled"
  );
}

function parseRailTransition(value: unknown, transferId: string): RailTransitionEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (
    input.transferId !== transferId ||
    typeof input.historyId !== "string" ||
    !/^[1-9][0-9]*$/.test(input.historyId) ||
    typeof input.observedAt !== "string" ||
    !Number.isFinite(Date.parse(input.observedAt))
  )
    return null;
  const nullableText = (key: string): string | null => {
    const text = input[key];
    return typeof text === "string" ? text.slice(0, 512) : null;
  };
  return {
    transferId,
    historyId: input.historyId,
    oldStatus: nullableText("oldStatus"),
    newStatus: nullableText("newStatus"),
    reason: nullableText("reason"),
    railStatus: nullableText("railStatus"),
    evidenceReference: nullableText("evidenceReference"),
    observedAt: input.observedAt,
  };
}

/**
 * Subscribe to the backend's per-transfer replayable stream. Native EventSource is used so the
 * browser can resume cross-origin streams with Last-Event-ID. After bounded failures, ownership
 * returns to the caller's REST polling loop. No wallet credentials or cookies are sent.
 */
export function subscribeTransferActivity(
  transferId: string,
  callbacks: TransferActivityCallbacks,
  options: TransferActivityOptions = {},
): () => void {
  if (!TRANSFER_ID_PATTERN.test(transferId) || BigInt(transferId) > MAX_TRANSFER_ID) {
    callbacks.onTransport("polling");
    callbacks.onError?.(new Error("Live activity is unavailable for this transfer identifier."));
    return () => undefined;
  }

  const base = getApiBaseUrl();
  const EventSourceConstructor = globalThis.EventSource;
  if (!base || (!options.eventSourceFactory && typeof EventSourceConstructor !== "function")) {
    callbacks.onTransport("polling");
    return () => undefined;
  }

  const streamUrl = new URL(`${base}/v1/transfers/${encodeURIComponent(transferId)}/stream`);
  streamUrl.searchParams.set("schemaVersion", "1.1");
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resyncController: AbortController | null = null;
  let stopped = false;
  const isStopped = () => stopped;
  let retries = 0;
  const seenHistory = new Set<string>();
  const maxReconnects = Math.max(0, Math.min(options.maxReconnects ?? 3, 5));
  const schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.cancelSchedule ?? clearTimeout;
  const delay =
    options.reconnectDelayMs ?? ((attempt) => Math.min(30_000, 1_000 * 2 ** (attempt - 1)));
  const closeSource = () => {
    source?.close();
    source = null;
  };
  const stop = () => {
    if (isStopped()) return;
    stopped = true;
    if (timer !== null) cancel(timer);
    timer = null;
    resyncController?.abort();
    resyncController = null;
    closeSource();
  };
  const fallback = () => {
    closeSource();
    if (!stopped) callbacks.onTransport("polling");
  };
  const emitUpdate = (value: unknown): FormattedTransfer | null => {
    try {
      const transfer = normalizeTransferRecord(value, transferId);
      callbacks.onUpdate(transfer);
      return transfer;
    } catch (error) {
      callbacks.onError?.(error instanceof Error ? error : new Error("Invalid transfer update."));
      return null;
    }
  };
  const scheduleFresh = () => {
    if (isStopped()) return;
    if (retries >= maxReconnects) {
      fallback();
      return;
    }
    retries += 1;
    callbacks.onTransport("resyncing");
    timer = schedule(
      () => {
        timer = null;
        connectFresh();
      },
      Math.max(0, Math.min(delay(retries), 30_000)),
    );
  };
  const resync = async () => {
    if (stopped) return;
    closeSource();
    callbacks.onTransport("resyncing");
    try {
      resyncController = new AbortController();
      const snapshot = await fetchTransferById(transferId, resyncController.signal);
      resyncController = null;
      if (isStopped()) return;
      if (snapshot === null) {
        callbacks.onTransport("not-found");
        stop();
        return;
      }
      callbacks.onUpdate(snapshot);
      if (isFinalizedTransfer(snapshot)) {
        callbacks.onTransport("complete");
        stop();
        return;
      }
      scheduleFresh();
    } catch (error) {
      resyncController = null;
      if (isStopped()) return;
      callbacks.onError?.(error instanceof Error ? error : new Error("Activity resync failed."));
      fallback();
    }
  };
  const parseEvent = (event: Event): unknown => {
    try {
      return JSON.parse((event as MessageEvent<string>).data) as unknown;
    } catch {
      callbacks.onError?.(new Error("The activity stream sent invalid event data."));
      fallback();
      return null;
    }
  };
  const connectFresh = () => {
    if (stopped) return;
    closeSource();
    callbacks.onTransport("connecting");
    try {
      const next = options.eventSourceFactory
        ? options.eventSourceFactory(streamUrl.toString())
        : new EventSourceConstructor(streamUrl.toString());
      source = next;
      next.addEventListener("open", () => {
        if (stopped || source !== next) return;
        retries = 0;
        callbacks.onTransport("live");
      });
      next.addEventListener("rail_transition", (event) => {
        if (stopped || source !== next) return;
        const transition = parseRailTransition(parseEvent(event), transferId);
        if (!transition) return;
        if (seenHistory.has(transition.historyId)) return;
        seenHistory.add(transition.historyId);
        if (seenHistory.size > 100) {
          const oldest = seenHistory.values().next().value;
          if (oldest) seenHistory.delete(oldest);
        }
        retries = 0;
        callbacks.onTransport("live");
        callbacks.onTransition(transition);
      });
      next.addEventListener("transfer_update", (event) => {
        if (stopped || source !== next) return;
        const transfer = emitUpdate(parseEvent(event));
        if (!transfer) {
          fallback();
          return;
        }
        retries = 0;
        callbacks.onTransport("live");
      });
      next.addEventListener("complete", (event) => {
        if (stopped || source !== next) return;
        const transfer = emitUpdate(parseEvent(event));
        if (!transfer) {
          fallback();
          return;
        }
        callbacks.onTransport("complete");
        stop();
      });
      next.addEventListener("resync", (event) => {
        if (stopped || source !== next) return;
        const payload = parseEvent(event) as { resync?: unknown } | null;
        if (payload?.resync === true) void resync();
        else fallback();
      });
      next.addEventListener("error", () => {
        if (stopped || source !== next) return;
        const closedState =
          options.closedState ??
          (typeof EventSourceConstructor === "function" ? EventSourceConstructor.CLOSED : 2);
        const closed = next.readyState === closedState;
        if (closed) {
          void resync();
          return;
        }
        callbacks.onTransport("reconnecting");
        retries += 1;
        if (retries >= maxReconnects) fallback();
      });
    } catch (error) {
      callbacks.onError?.(
        error instanceof Error ? error : new Error("Activity stream unavailable."),
      );
      fallback();
    }
  };

  connectFresh();
  return stop;
}

export async function fetchTransferEvidence(
  transfer: FormattedTransfer,
  signal?: AbortSignal | TransferRequestOptions,
): Promise<TransferProof> {
  if (!/^[1-9][0-9]{0,18}$/.test(transfer.id) || BigInt(transfer.id) > 9223372036854775807n)
    throw new Error("Detailed proof lookup is unavailable for this transfer identifier.");
  const value = await request<unknown>(`/v1/transfers/${transfer.id}/evidence`, false, signal);
  return parseTransferProof(value, transfer);
}

export interface ReconciliationResult {
  readonly reference: LocalTransferReference;
  readonly transfer: FormattedTransfer | null;
  readonly error: string | null;
}

export function localTransferMatches(
  reference: LocalTransferReference,
  record: FormattedTransfer,
): boolean {
  const checkpoint = reference.checkpoint;
  return (
    record.origin.chain === "stellar-testnet" &&
    record.origin.sender === checkpoint.account &&
    record.origin.txHash.toLowerCase() === checkpoint.txHash &&
    record.origin.token ===
      (checkpoint.token ?? (checkpoint.router === TESTNET.router ? TESTNET.token : "")) &&
    record.origin.router === checkpoint.router &&
    record.route === checkpoint.route &&
    record.destination.recipient.toLowerCase() === checkpoint.recipient.toLowerCase() &&
    record.destination.chain === destinationFor(checkpoint.destination).key
  );
}

/** Compatibility fallback: the current backend has by-tx reads, no bulk endpoint. */
export async function reconcileTransfers(
  account: string,
  references: readonly LocalTransferReference[],
  signal?: AbortSignal,
): Promise<ReconciliationResult[]> {
  const selected = references
    .filter(
      (ref) =>
        ref.checkpoint.account === account &&
        ref.checkpoint.stage === "bridge" &&
        /^[0-9a-f]{64}$/.test(ref.checkpoint.txHash),
    )
    .filter(
      (ref, index, all) =>
        all.findIndex((other) => other.checkpoint.txHash === ref.checkpoint.txHash) === index,
    )
    .slice(0, 20);
  const results: ReconciliationResult[] = selected.map((reference) => ({
    reference,
    transfer: null,
    error: "Lookup pending.",
  }));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, selected.length) }, async () => {
      while (next < selected.length) {
        const index = next++;
        const reference = selected[index];
        if (!reference) continue;
        try {
          if (signal?.aborted) throw new Error("Local source lookup cancelled.");
          const record = await fetchTransferByTx(reference.checkpoint.txHash, signal);
          const matches = record !== null && localTransferMatches(reference, record);
          results[index] = {
            reference,
            transfer: matches ? record : null,
            error:
              record && !matches
                ? "Indexer identity does not match this local source reference."
                : null,
          };
        } catch (cause) {
          results[index] = {
            reference,
            transfer: null,
            error: cause instanceof Error ? cause.message : "Lookup failed.",
          };
        }
      }
    }),
  );
  return results;
}
