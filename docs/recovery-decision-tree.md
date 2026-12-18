# Support Decision Tree: Pending Transfer vs. Parked Claim

This guide helps contributor support distinguish a **pending transfer** from a **parked claim**, direct users to the right screen, explain why the states differ, and identify what evidence is still needed before any retry or settlement.

All examples below use **synthetic** checkpoint and claim states. Never ask users to share private keys or raw browser storage dumps; ask only for public transaction hashes, claim numbers, or the public recovery export produced by `CheckpointRecoveryInspector`.

---

## Why the Two States Differ

1. **Pending transfer (`TransferCheckpoint`)**
   - Represents a **source Stellar transaction** (`stage: "conversion"` or `stage: "bridge"`) stored under `hyperion.testnet.pending-transfer`.
   - Tracks whether the signed source transaction was broadcast and confirmed on Stellar Testnet.
   - Source confirmation on Stellar **does not** establish destination delivery or create a parked claim on its own.
   - Handled on the **Bridge home screen (`/`)** inside the recovery banner and `CheckpointRecoveryInspector` (`src/components/bridge/CheckpointRecoveryInspector.tsx`).

2. **Parked claim (`PendingClaim` / `ClaimSettlementCheckpoint`)**
   - Represents an **unsettled claim recorded on the router contract** (`stage === "parked"` in the transfer indexer, or `settled === false` from `getClaims`) where funds are held on Stellar for a recorded recipient.
   - Settling a parked claim is a separate on-chain transaction (`submitSettleClaim` or `submitSettleClaims`) that pays the recorded recipient, never an arbitrary caller.
   - Handled on the **Recover screen (`/recover`)** (`src/components/bridge/ClaimRecovery.tsx`) or on the **Transfer detail screen (`/transfers/[txHash]`)** when the claim's deployment matches the current app deployment.

---

## Decision Tree

```mermaid
flowchart TD
  Start["User reports an incomplete transfer or missing funds"] --> HasClaim{"Does Transfer History (/transfers) or getClaims show a parked claim?"}

  HasClaim -->|No| HasCheckpoint{"Is a pending TransferCheckpoint saved on Bridge (/)?"}
  HasCheckpoint -->|No| CheckHistory["Open /transfers and search by txHash, recipient, or nonce"]
  CheckHistory --> HistoryOutcome{"Indexed record found?"}
  HistoryOutcome -->|No| AskSourceHash["Evidence needed: 64-char Stellar source txHash and sender address"]
  HistoryOutcome -->|Yes, stage in-flight| OpenDetail["Open /transfers/[txHash] to inspect source confirmation and destination delivery"]
  HistoryOutcome -->|Yes, stage parked| OpenRecover["Open /recover (ClaimRecovery)"]

  HasCheckpoint -->|Yes| CheckStage{"What is checkpoint.stage?"}
  CheckStage -->|conversion| ConvOutcome["Open / (Bridge + CheckpointRecoveryInspector): check conversion source status"]
  CheckStage -->|bridge| BridgeOutcome["Open / (Bridge + CheckpointRecoveryInspector): check bridge source status"]

  ConvOutcome --> SourceStatus{"Observed sourceResult.status?"}
  BridgeOutcome --> SourceStatus

  SourceStatus -->|pending| WaitPending["Keep checkpoint; re-check status later. Do not submit another transfer."]
  SourceStatus -->|unknown| CompareExport["Use CheckpointRecoveryInspector: paste public recovery export and run Check recovery evidence"]
  SourceStatus -->|failed| SafeRetry["Source tx failed on Stellar; no bridge/delivery was initiated. Safe to start a new transfer."]
  SourceStatus -->|confirmed, conversion| ContinueBridge["Conversion confirmed; review and approve the separate bridge step on /"]
  SourceStatus -->|confirmed, bridge| TrackDelivery["Source confirmed on Stellar; open /transfers/[txHash] to track destination delivery"]

  HasClaim -->|Yes, parked claim| CheckSettlementTx{"Is a ClaimSettlementCheckpoint saved on /recover?"}
  CheckSettlementTx -->|Yes| CheckSettleStatus["Open /recover: run Check settlement status before signing another settlement"]
  CheckSettlementTx -->|No| CheckDeployment{"Does claim.deployment match this app deployment?"}
  CheckDeployment -->|No| WrongDeployment["Read-only here: open the original verified deployment matching claim.deployment"]
  CheckDeployment -->|Yes| CheckCustody{"Is claim.custody.status verified with sufficient routerBalance?"}
  CheckCustody -->|No / unknown| CustodyEvidence["Evidence needed: on-chain router token custody read and claim ID"]
  CheckCustody -->|Yes| SettleOnRecover["Open /recover (or /transfers/[txHash]) to review exact amounts and settle the claim"]
```

---

## Synthetic Case Matrix

| Synthetic Case                                                                                                                 | State & Screen to Open                                                            | Why It Differs                                                                                                                           | Evidence Still Needed                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Pending conversion checkpoint** (`stage: "conversion"`, `sourceResult.status: "pending"`, `txHash: "1111...1111"`)        | **Bridge (`/`)** with `CheckpointRecoveryInspector`                               | Source swap to USDC is still awaiting Stellar confirmation; no bridge transaction has been signed yet.                                   | Wait for Stellar RPC/Horizon confirmation of the conversion `txHash` before reviewing a bridge quote.                                |
| **2. Unknown source broadcast** (`stage: "bridge"`, `status: "unknown"`, `source: "unknown"`, `unresolved: true`)              | **Bridge (`/`)** with `CheckpointRecoveryInspector` ("Compare a recovery export") | Neither RPC nor Horizon confirmed or rejected the signed hash. Resubmitting risks a duplicate transfer.                                  | Public recovery export metadata (v1, under 16 KB) checked via `reconcileCheckpointImport` until `status` is `confirmed` or `failed`. |
| **3. Confirmed bridge source, no delivery yet** (`stage: "bridge"`, `status: "confirmed"`, `source: "rpc"`)                    | **Transfer Detail (`/transfers/[txHash]`)**                                       | Stellar confirmed the origin lock/burn, but destination relay/attestation is tracked separately from source confirmation.                | Indexed transfer record and destination proof evidence (`EvidenceTimeline`) or destination `txHash`.                                 |
| **4. Parked claim, matching deployment** (`stage: "parked"`, `claim.id: "42"`, `settled: false`, `custody.status: "verified"`) | **Recover (`/recover`)** via `ClaimRecovery` (or `/transfers/[txHash]`)           | The transfer entered the claim queue on the Stellar router; funds are parked on-chain for `claim.recipient`, not in flight on the relay. | On-chain claim verification (`getClaims`), verified router token custody (`routerBalance`), and settler wallet approval.             |
| **5. Parked claim, deployment mismatch** (`claim.deployment.revision !== STELLAR_DEPLOYMENT.wasmHash`)                         | **Read-only on `/transfers/[txHash]`**; switch to the matching deployment         | Claim settlement is bound to the exact router address and WASM revision that parked the claim.                                           | The original deployment URL matching `claim.deployment.chain`, `claim.deployment.router`, and `claim.deployment.revision`.           |
| **6. Pending claim settlement** (`ClaimSettlementCheckpoint` saved in `hyperion.testnet.pending-claim-settlement`)             | **Recover (`/recover`)** status banner                                            | A settlement transaction was signed; its on-chain outcome must be reconciled before another settlement attempt.                          | `resolveClaimSettlementCheckpoint` outcome (`confirmed`, `failed`, or `unknown`) and refreshed `getClaims` state.                    |

---

## Support Checklist Before Escalating

1. **Confirm which checkpoint exists** (or if neither exists, search `/transfers` by `txHash`, `recipient`, or `nonce`).
2. **Verify network and deployment alignment** (`checkpointNetworkMatches` for checkpoints; `claimMatchesDeployment` for parked claims).
3. **Collect only public evidence**:
   - 64-character Stellar `txHash`
   - Public `RecoveryAudit` JSON downloaded from `CheckpointRecoveryInspector` (`hyperion-recovery-audit.json`)
   - Numeric `claim.id` and `claim.deployment` metadata when investigating a parked claim.
