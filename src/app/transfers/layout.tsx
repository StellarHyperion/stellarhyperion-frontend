import type { Metadata } from "next";
import type { ReactNode } from "react";
import { TRANSFER_ACTIVITY_TITLE } from "../../lib/transfer-detail-title";

export const metadata: Metadata = { title: TRANSFER_ACTIVITY_TITLE };

export default function TransfersLayout({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
