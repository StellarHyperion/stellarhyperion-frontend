# Reading a claim record without changing it

The bridge claim panel in `src/components/bridge/ClaimRecovery.tsx` has to answer three
questions before it lets anyone settle anything: who is the expected recipient, which claim
is this, and what does the router custody look like right now. All three come from a claim
record that the page reads, not from anything the page writes.

This note shows how to read those fields from a synthetic record and states plainly what
inspecting does and does not do.

## The three reads

### 1. Expected recipient

The expected recipient is the address that is entitled to the claim, and it is carried in
two places that must agree:

- `PendingClaim.recipient` on the claim the router returned.
- `ClaimSettlementCheckpoint.recipient` and `ClaimSettlementCheckpoint.account` on the local
  record saved when a settlement was signed.

```ts
const record: PendingClaim = {
  id: 21n,
  recipient: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  token: TESTNET.token,
  amount: 10_000_001n,
  settled: false,
  sourceTxHash: null,
  sourceTransferId: null,
  eligibility: {
    status: "eligible",
    reason: "Recorded entitlement is withdrawable.",
    previewMethod: "preview_claim",
    trustline: "not-required",
  },
  custody: { status: "verified", routerBalance: 10_000_001n, reason: null },
  deployment: {
    chain: "stellar-testnet",
    router: TESTNET.router,
    networkPassphrase: TESTNET.networkPassphrase,
    wasmHash: "f".repeat(64),
    commit: "0".repeat(40),
    deployedLedger: 1,
  },
};

const expectedRecipient = record.recipient;
```

If the two disagree, the panel refuses to treat the saved settlement as the same claim.

### 2. Claim identity

Identity is the claim id plus the token and the router it belongs to, never the amount alone
and never the transaction hash alone. `claimSettlementIdentities` in
`src/contracts/checkpoint.ts` expands a saved checkpoint into the identities it covers, which
is how a batch settlement is matched back to individual claims.

```ts
const identities = claimSettlementIdentities(checkpoint);
const matches = (claim: PendingClaim) =>
  identities.some(
    (identity) =>
      identity.claimId === String(claim.id) &&
      identity.token === claim.token &&
      identity.router === claim.deployment.router,
  );
```

The signed hash names claims, not balances. A hash whose claims no longer resolve to the same
recipient, token and router is stale evidence, and the panel says so instead of guessing.

### 3. Custody state

`PendingClaim.custody` reports whether the router currently holds the funds that the claim
needs:

- `status: "verified"` with `routerBalance` greater than or equal to `amount` means the
  withdrawable amount is covered, and the amount is reported in base units.
- `status: "unverified"` or `status: "shortfall"` means the panel must not present the claim
  as ready, whatever the eligibility says.

```ts
const covered =
  record.custody.status === "verified" &&
  record.custody.routerBalance !== null &&
  record.custody.routerBalance >= record.amount;
```

Eligibility and custody are separate answers on purpose: an entitlement can be real while the
router is temporarily short, and a covered router balance means nothing if the entitlement is
not recorded.

## Inspecting is read only

Reading these fields does not settle, sign, submit or otherwise change the claim:

- `getClaims` and the panel's status check only read. They call the router's preview path and
  the Horizon and Soroban read endpoints, and they write nothing on chain.
- `resolveClaimSettlementCheckpoint` reads the router to work out whether a signed hash has
  landed. It never submits a transaction and never moves funds.
- The only code paths that can change state are `submitSettleClaim` and `submitSettleClaims`,
  and both require a wallet signature that the visitor grants per claim.
- The one local write in the read path is the checkpoint store, and it is written by the
  settlement flow, not by inspection. A status check can clear a local checkpoint when the
  chain confirms settlement, which is a bookkeeping decision about the local record, not a
  change to the claim itself.

So a page load, a status check and a failed lookup are all safe to repeat. Nothing in the read
path can spend the claim, and nothing needs a wallet connection.
