# Transfer Evidence Drawer Reference for Support

This reference documents the data sources and fields shown on the Transfer Detail page (`/transfers/[txHash]`), `EvidenceTimeline`, and the collapsible **Inspect public proof references** drawer (`EvidenceProofDrawer`). Use it during transfer support to inspect exact on-chain and indexed values without mistaking provider or source status for verified destination delivery.

Key rule: **source confirmation and provider execution are never destination proof.** A transfer is treated as delivered only when independent destination payment evidence matches the recorded recipient, token, amount, and canonical receipt.

---

## 1. Three Separate Evidence Sources

The Transfer Detail page combines three distinct read-only sources. Each source answers a different question and fails independently:

- **Source RPC** (`readTransaction(txHash)` against Stellar Testnet RPC)
  - Establishes whether the 64-character Stellar source transaction was confirmed, failed, or remains unknown.
  - Does not prove that the indexer recorded the transfer or that destination delivery arrived.
- **Transfer Indexer** (`GET /v1/transfers/by-tx/:txHash` and SSE `/v1/transfers/:id/stream`)
  - Establishes the indexed route, source and destination amounts, timestamps, rail diagnostics, proof revisions, and claim record.
  - Provider `railStatus` or candidate hashes do not prove final payment.
- **Destination Proof Evidence** (`GET /v1/transfers/:id/evidence`, lazy-loaded in `EvidenceProofDrawer`)
  - Establishes the canonical receipt, block hashes, token manager mapping, exact payment, and five independent proof checks.
  - Available from the indexer only for route `1` (Axelar ITS).

You can share a direct link to the source or destination sections using the URL fragments `#source-details` and `#destination-details` (via the **Copy source link** and **Copy destination link** buttons). Changing the fragment never triggers an extra lookup.

---

## 2. Source RPC Fields (`TransactionResult`)

Shown in the **Stellar transaction** section (`#source-details`):

- `status` (`confirmed`, `pending`, `failed`): `confirmed` means committed on Stellar Testnet; `failed` means no transfer was dispatched; `pending` means the RPC outcome is unknown.
- `txHash` (64-character lowercase hex string): public Stellar transaction hash; links to Stellar Expert (`stellar.expert/explorer/testnet/tx/<hash>`).
- `reason` (optional diagnostic string): shown when the RPC returns a failure or diagnostic reason.

If Stellar RPC is unreachable, the page displays an alert (`Source lookup is unavailable`) and a direct Stellar Expert link so support can inspect the source hash manually.

---

## 3. Transfer Indexer Fields (`FormattedTransfer`)

Shown in the **Proof leg status** panel, **Indexed transfer status** section (`#destination-details`), and `EvidenceTimeline`.

### Proof Leg Status (`describeProofLegStatus`)

Instead of a generic wait state or fabricated progress percentage, the page classifies the missing leg from existing RPC and indexer evidence:

- `missing-source`: neither Stellar RPC nor the indexer has confirmed source transaction evidence yet.
- `missing-destination-record`: source is confirmed, but no destination transaction record has been indexed yet (even if a provider reference exists).
- `destination-awaiting-verification`: a destination transaction (or replacement proof revision) was discovered, but matching delivery proof is not verified yet.
- `verified`: both source confirmation and verified destination payment proof are recorded.
- `failed`: source transaction failed on Stellar or the transfer failed; no destination proof is expected.

### Core Indexed Fields

- **Route and stage**: `id`, `route` (`0` CCTP, `1` Axelar ITS, `2` Axelar GMP, `3` Allbridge), `stage`. The UI displays `getEvidenceAwareStage`, which stays `destination pending` unless destination evidence is verified.
- **Origin**: `chain`, `txHash`, `block`, `observedAt`, `sender`, `token`, `symbol`, `decimals`, `grossAmount`, `fee`, `netAmount`, plus optional `router` and `revision`. Missing decimals render as `base units`.
- **Destination**: `chain`, `recipient`, `token`, `representation`, `symbol`, `decimals`, `amount`, `delivered`, `block`, `txHash`, `deliveredAt`. `amount` is labeled `(not verified)` and marked candidate-only until `hasVerifiedDestinationEvidence` passes.
- **Rail (provider diagnostics)**: `status`, `railStatus`, `reference`, `attestedAt`, `lastError`. Backend diagnostics only; `rail.reference` is shown only if it passes `publicIdentifier` or `publicReference`.
- **Proof revision**: `status` (`valid`, `reconciled`, `invalidated`), `previousTxHash`, `replacementTxHash`, `reason`. When `status === "invalidated"`, the transfer is treated as unverified and candidate-only, not as a second source transfer.
- **Claim**: `id`, `settled`, optional `deployment` (`chain`, `router`, `revision`). Claims with mismatched deployments are read-only; unsettled claims still require on-chain verification.

### Live Backend Activity (`subscribeTransferActivity`)

The **Live backend activity** box reports stream transport state (`connecting`, `live`, `reconnecting`, `resyncing`, `polling`, `complete`, `not-found`) and recent `rail_transition` events (`oldStatus`, `newStatus`, `reason`, `evidenceReference`, `observedAt`). Rail transitions are operational diagnostics and never override destination payment proof.

---

## 4. Evidence Drawer Fields (`EvidenceProofDrawer`)

The drawer (**Inspect public proof references**) is closed by default and performs no network request until expanded.

### Always Shown (From the Indexed Record)

- **Source transaction** (`origin.txHash`): validated by `publicIdentifier` (64-character hex, optional `0x`); otherwise `Public hash unavailable`.
- **Source block / ledger** (`origin.block`): digits only (`/^[0-9]{1,20}$/`); otherwise `Unavailable`.
- **Provider candidate, unverified** (`rail.reference`): shown as a public hex identifier or an allowlisted HTTPS explorer URL without query parameters or embedded credentials.

### Loaded on Expansion (Route `1` / Axelar ITS via `GET /v1/transfers/:id/evidence`)

When expanded for an Axelar ITS transfer (`route === 1`), the client fetches `/v1/transfers/:id/evidence` and projects the response through `parseTransferProof`. Raw provider payloads and `quarantined` entries are discarded and never rendered:

- **Message / command** (`command.id`): 64-character hex identifier (`publicIdentifier`).
- **Execution receipt transaction** (`command.executionTransaction`): 64-character hex; must match `destinationReceipt.transactionHash` and `destination.txHash`.
- **Receipt block number** (`destinationReceipt.blockNumber`): base-10 integer; must match `destination.block`.
- **Receipt block hash** (`destinationReceipt.blockHash`): 64-character hex block hash (`publicIdentifier`).
- **Token mapping proof block** (`tokenManagerMapping.proofBlockNumber`): base-10 integer; `tokenManagerMapping.verified` must be `true`.
- **Token mapping block hash** (`tokenManagerMapping.proofBlockHash`): 64-character hex block hash (`publicIdentifier`).
- **Payment token** (`tokenPayment.token`): EVM address (`0x` + 40 hex); must match `destination.token`.
- **Payment recipient** (`tokenPayment.recipient`): EVM address (`0x` + 40 hex); must match `destination.recipient`.
- **Payment amount in token base units** (`tokenPayment.amount`): positive base-10 integer; must match `destination.amount` exactly.
- **Canonical receipt last rechecked** (`destinationReceipt.lastRevalidatedAt`): strict 24-character ISO-8601 UTC timestamp or fallback notice.

For routes other than `1` (such as CCTP, route `0`), the drawer explicitly states that command and canonical receipt details are unavailable from the indexer for that provider and directs support to the public source and destination explorer links.

### The Five Independent Proof Checks (`PROOF_CHECKS`)

All five checks must pass, alongside `evidenceStatus === "canonical"`, `providerExecutionSufficient === false`, `destinationReceipt.canonical === true`, `destinationReceipt.status === "success"`, `tokenPayment.exactMatch === true`, and `transfer.destination.delivered === true`, before the drawer reports `verified`:

1. **Command identity matched** (`commandIdentityMatched`): Command identity matches this source transfer.
2. **Successful destination receipt** (`successfulDestinationReceipt`): The destination execution receipt succeeded.
3. **Receipt canonical** (`receiptCanonical`): The stored receipt belongs to the canonical block.
4. **Token manager scoped to proof block** (`tokenManagerScopedToProofBlock`): The token manager mapping is scoped to the proof block.
5. **Exact ERC-20 payment matched** (`exactErc20PaymentMatched`): The exact token payment matches the recorded recipient and amount.

If any single check fails, or if any receipt or payment field disagrees with the indexed transfer, `parseTransferProof` keeps `status` as `candidate` and every check displays as `Unverified`.

---

## 5. How to Inspect Exact Values in Support

Follow this sequence before telling a user a transfer is complete or failed:

1. **Confirm the source leg (`#source-details`).**
   - Verify the 64-character `txHash` in the page header and check **Stellar transaction**.
   - If `status` is `failed`, no destination delivery will occur.
   - If `status` is `confirmed`, the source burn or lock succeeded on Stellar, but destination delivery is still unverified.

2. **Read the Proof leg status panel.**
   - `Missing source proof`: wait for Stellar confirmation or check Stellar Expert directly.
   - `Missing destination record`: the source is confirmed, but the indexer has not recorded a destination transaction yet.
   - `Destination discovered, awaiting verification`: a candidate destination hash exists, but proof checks have not passed (or an earlier proof was invalidated).

3. **Compare exact amounts and token identity (`#destination-details`).**
   - Check **Source amount before fee**, **Source relay fee**, and **Source amount after fee** separately from **Destination amount**.
   - Source net amount and quote minimum are separate values; do not treat source net amount as the delivered amount.
   - If **Destination amount** is labeled `(not verified)` or `(candidate only; matching delivery evidence is not verified)`, it is not confirmed delivery.
   - Verify **Destination token** (symbol, decimal precision, token address, and representation) so ITS wrapped tokens are not confused with native Circle USDC.

4. **Expand Inspect public proof references (`EvidenceProofDrawer`).**
   - For Axelar ITS (`route === 1`), verify the status sentence reads: _"The recorded destination payment passes all stored proof checks."_
   - Confirm all five checklist rows begin with `Passed:` (not `Unverified:`).
   - Compare **Payment token**, **Payment recipient**, and **Payment amount in token base units** against the expected destination address and base-unit amount.
   - If the drawer lookup fails, use **Retry proof lookup**; a failed proof read leaves destination checks unverified.

5. **Check link labels before sharing explorer references.**
   - `View confirmed source transaction` links to the committed Stellar source transaction.
   - `View candidate provider reference (not verified)` and `View candidate destination transaction (not verified)` indicate unverified candidates.
   - `View verified destination transaction` appears only when `hasVerifiedDestinationEvidence` is true.

---

## 6. Common Support Pitfalls to Avoid

- **Do not equate `rail.railStatus` (for example `executed`) with completed delivery.** Provider execution is explicitly insufficient (`providerExecutionSufficient: false`); destination payment must still pass canonical receipt and exact payment verification.
- **Do not equate a confirmed Stellar transaction with destination delivery.** Source confirmation only proves the origin leg executed on Stellar Testnet.
- **Do not treat a `proofRevision` (`invalidated` or `reconciled`) as a second user transfer.** It records a change to destination evidence (for example after a destination reorg) for the same source transfer.
- **Do not guess decimals when the indexer omits them.** Base-unit values are shown intentionally until token precision is known.
- **Do not ask users for private keys or raw browser storage.** Collect only public 64-character source hashes, claim numbers, or shareable `#source-details` / `#destination-details` links.
