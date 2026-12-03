import type { Metadata } from "next";
import { ClaimRecovery } from "../../components/bridge/ClaimRecovery";
import { Column } from "../../components/chrome";

export const metadata: Metadata = { title: "Recover" };

export default function RecoverPage() {
  return (
    <Column>
      <ClaimRecovery />
    </Column>
  );
}
