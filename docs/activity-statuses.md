# Activity statuses: what users can rely on

This page explains what the statuses shown in Activity mean, which of them are safe
to rely on when confirming a receipt, and which are not. It reuses the vocabulary
from [Transfer Evidence Drawer Reference](evidence-drawer-reference.md) rather than
introducing new terms.

The short version: **source confirmation and provider execution are never
destination proof.** A transfer is treated as delivered only when independent
destination payment evidence matches the recorded recipient, token, amount, and
canonical receipt.

![Activity list with verified and pending records](images/activity-statuses-list.png)

_Placeholder: a real screenshot of the Activity list (`/transfers`) showing one
verified record and one record still awaiting destination verification. Not
generated yet, because the application does not build in this workspace, so the
page cannot be rendered. See "Missing screenshots" below._

---

## 1. The three sources behind a status

Activity combines three read-only sources, and each one answers a different
question:

- **Observed source (Source RPC)** against Stellar Testnet RPC. Establishes whether
  the 64-character Stellar source transaction was confirmed, failed, or remains
  unknown. It does not prove the indexer recorded the transfer or that a
  destination delivery arrived.
- **Indexed source (Transfer Indexer)** via `GET /v1/transfers/by-tx/:txHash` and
  the stream at `/v1/transfers/:id/stream`. Establishes the indexed route, source
  and destination amounts, timestamps, rail diagnostics, proof revisions, and the
  claim record.
- **Verified payment (Destination Proof Evidence)** via
  `GET /v1/transfers/:id/evidence`, lazy-loaded when the proof drawer is expanded.
  Establishes the canonical receipt, block hashes, token mapping, exact payment,
  and five independent proof checks. It is available from the indexer only for
  route `1` (Axelar ITS).

The three sources fail independently, so a status from one must not be read as a
status from another.

![Evidence timeline with source, provider candidate, and destination payment](images/activity-statuses-timeline.png)

_Placeholder: a real screenshot of the Evidence timeline on the Transfer Detail
page, showing the source row confirmed, the provider row candidate, and the
destination row awaiting verification. Not generated yet. See "Missing
screenshots"._

---

## 2. Evidence timeline rows

`getEvidenceTimeline` returns three rows. Each row has a label, a status, and a
detail sentence.

The three rows are:

- **Source transaction** (`Source transaction`): the Stellar source transaction
  (`origin.txHash`). Status values are `confirmed` and `unknown`.
- **Provider candidate** (`Provider candidate`): the provider reference
  (`rail.reference`) and its rail status. Status values are `candidate` and `pending`.
- **Destination payment** (`Destination payment`): the destination record and its
  verified payment proof. Status values are `verified`, `candidate`, `unknown`, and
  `pending`.

| ------------------- | -------------------------------------------------------------- | --------------------------------------------- |
| Source transaction | The Stellar source transaction (`origin.txHash`). | `confirmed`, `unknown` |
| Provider candidate | The provider reference (`rail.reference`) and its rail status. | `candidate`, `pending` |
| Destination payment | The destination record and its verified payment proof. | `verified`, `candidate`, `unknown`, `pending` |

A source row is `confirmed` when `origin.txHash` is present, and `unknown` when it
is missing. The `confirmed` label describes a recorded source hash, not a fresh
RPC read.

The provider row is `candidate` when a provider reference exists and `pending` when
it does not. A provider reference is a candidate by design: it is not delivery
proof.

The destination row is the only row that can be `verified`. It becomes `verified`
only when `hasVerifiedDestinationEvidence` is true. Otherwise it is `candidate`
when a destination transaction hash exists, `unknown` when `delivered` is true
without a verified proof, and `pending` when there is nothing yet.

---

## 3. Which status is safe to rely on

Use this table before telling a user that a transfer completed, failed, or is still
running. The safe-to-rely-on answer for each status:

- Source confirmed: no. It confirms the origin leg only.
- Source failed: yes, for failure. A confirmed source is required before
  destination delivery can exist.
- Source unknown: no. Wait for confirmation or check Stellar Expert directly.
- Provider candidate: no. Never treat provider execution as delivery.
- Destination candidate: no. The amount may be labeled `(not verified)` or
  `(candidate only)`.
- Destination verified: yes. This is the only status that supports receipt
  confirmation.
- Destination pending: no. Wait, or check whether the record is indexed at all.
- Destination unknown: no. The flag alone is not proof.
- Proof revision invalidated: no. Treated as candidate-only, not as a second
  transfer.
- Proof revision reconciled: only once the replacement verifies. Not a second
  user transfer.

Two rules follow from the table:

- Do not equate `rail.railStatus` (for example `executed`) with completed
  delivery. Provider execution is explicitly insufficient
  (`providerExecutionSufficient: false`).
- Do not equate a confirmed Stellar transaction with destination delivery. Source
  confirmation only proves the origin leg executed on Stellar Testnet.

---

## 4. Indexed transfer status and proof revisions

The indexed record also carries a `stage` and an optional `proofRevision`. The UI
shows `getEvidenceAwareStage`, which stays `destination pending` unless destination
evidence is verified, and reports `failed` or `parked` directly when the record is
in one of those states.

Proof revisions change destination evidence for the same source transfer. A
`proofRevision` with status `invalidated` or `reconciled` is not a second user
transfer, and neither status is safe to rely on until the current evidence verifies.

- `stage` is the indexed lifecycle stage, made evidence aware by the UI. It
  reports `failed` or `parked` for a negative conclusion and never as proof of
  success. Other values include `destination pending`.
- `proofRevision.status` reports whether the stored destination evidence is
  current. It is `valid` only when the underlying checks pass; `reconciled` and
  `invalidated` are not proof.

| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `stage` | The indexed lifecycle stage, made evidence aware by the UI. Values are `failed`, `parked`, `destination pending`, and others. | Only `failed` or `parked` for a negative conclusion; never as proof of success. |
| `proofRevision.status` | Whether the stored destination evidence is current. Values are `valid`, `reconciled`, `invalidated`. | `valid` only when the underlying checks pass; `reconciled` and `invalidated` are not proof. |

![Detail page for a verified record](images/activity-statuses-detail-verified.png)

_Placeholder: the Transfer Detail page for a verified record, showing the verified
destination amount and the verified status sentence. Not generated yet._

![Detail page for a record with a failed source](images/activity-statuses-detail-failed.png)

_Placeholder: the Transfer Detail page for a record whose source failed, showing
the failed source and no destination delivery. Not generated yet._

![Detail page for a candidate-only record](images/activity-statuses-detail-candidate.png)

_Placeholder: the Transfer Detail page for a record with a destination hash but
failed proof checks, showing the candidate-only amount label and the unverified
destination row. Not generated yet._

For route `0` (CCTP) and other non-Axelar routes, the proof drawer states that
command and canonical receipt details are unavailable from the indexer and points
to the public source and destination explorer links. In that case the drawer
cannot report `verified`, so treat the destination as unverified even if the UI
looks complete.

---

## 5. Reading the five proof checks

The drawer reports `verified` only when all five checks pass, together with
`evidenceStatus === "canonical"`, `providerExecutionSufficient === false`,
`destinationReceipt.canonical === true`, `destinationReceipt.status === "success"`,
`tokenPayment.exactMatch === true`, and `transfer.destination.delivered === true`.

1. Command identity matched
2. Successful destination receipt
3. Receipt canonical
4. Token manager scoped to proof block
5. Exact ERC-20 payment matched

If any single check fails, or any receipt or payment field disagrees with the
indexed transfer, `parseTransferProof` keeps `status` as `candidate` and every
check displays as `Unverified`. A drawer lookup failure leaves destination checks
unverified; use Retry proof lookup and do not treat the failed read as success.

![Proof drawer with verified checks](images/activity-statuses-drawer-verified.png)

_Placeholder: a real screenshot of the Inspect public proof references drawer with
all five rows showing `Passed:` and the status sentence reading "The recorded
destination payment passes all stored proof checks." Not generated yet. See
"Missing screenshots"._

![Proof drawer with a failed check](images/activity-statuses-drawer-candidate.png)

_Placeholder: a real screenshot of the same drawer with one check failing, showing
every row as `Unverified` and status `candidate`. Not generated yet. See "Missing
screenshots"._

---

## 6. Missing screenshots

The workspace does not currently build, so no of these could be captured. Each
entry names the file, the page state it must show, and how to produce it once the
build is fixed.

Missing files and the page state each must show:

- `images/activity-statuses-list.png`: `/transfers` with two records, one with a
  verified destination and one with a confirmed source but no destination record,
  showing the list rows and their status labels.
- `images/activity-statuses-timeline.png`: `/transfers/<source-hash>` for the
  verified record, with the Evidence timeline expanded, showing source confirmed,
  provider candidate, and destination payment verified.
- `images/activity-statuses-detail-verified.png`: `/transfers/<source-hash>` for
  the verified record, full page, showing the status sentence and the verified
  destination amount.
- `images/activity-statuses-detail-candidate.png`: `/transfers/<source-hash>` for
  a record with a destination hash but failed proof checks, showing the
  candidate-only amount label and unverified destination row.
- `images/activity-statuses-detail-failed.png`: `/transfers/<source-hash>` for a
  record whose source failed, showing the failed source and the absence of
  destination delivery.
- `images/activity-statuses-drawer-verified.png`: the proof drawer expanded for
  the verified route `1` record, with all five rows `Passed:`.
- `images/activity-statuses-drawer-candidate.png`: the proof drawer expanded for
  a record with a failing check, with every row `Unverified:`.

The script `scripts/render-activity-status-screenshots.mjs` serves fixture records
for these states and captures the shots with Playwright once the application
builds. It currently aborts or renders the error page, which is why the images are
not committed. Run it with the dev server listening on port 3000 after fixing the
build.

---

## 7. Support checklist

1. Confirm the source leg in the Stellar transaction section. A `failed` source
   means no destination delivery will occur.
2. Read the proof leg status panel. `Missing source proof`, `Missing destination
record`, and `Destination discovered, awaiting verification` each map to a
   specific wait or check.
3. Compare source amounts before fee, relay fee, and after fee against the
   destination amount. A source net amount is not the delivered amount.
4. Expand the proof drawer for route `1` and confirm all five rows read `Passed:`.
5. Check link labels before sharing explorer references. `View candidate ...
(not verified)` labels mark unverified candidates, and `View verified destination
transaction` appears only when destination evidence is verified.

For the field-level reference behind every status above, see
[Transfer Evidence Drawer Reference](evidence-drawer-reference.md).
