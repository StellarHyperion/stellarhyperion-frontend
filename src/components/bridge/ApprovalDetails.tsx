import type { WalletApprovalProvenance } from "../../wallets/stellar";
import styles from "./Bridge.module.css";

export function ApprovalDetails({
  approval,
  issuer,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
}) {
  return (
    <details className={styles.assetNote}>
      <summary>Wallet approval details</summary>
      <div>
        Account: <bdi dir="ltr">{approval.account}</bdi>
      </div>
      <div>
        Network: <bdi dir="ltr">{approval.network}</bdi>
      </div>
      <div>
        Operation:{" "}
        {approval.operation === "claim-settlement" ? "Claim settlement" : approval.operation}
      </div>
      {issuer && (
        <div>
          Source issuer: <bdi dir="ltr">{issuer}</bdi>
        </div>
      )}
    </details>
  );
}
