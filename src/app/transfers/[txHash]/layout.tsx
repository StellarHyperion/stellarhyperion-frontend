import type { Metadata } from "next";
import type { ReactNode } from "react";
import { TRANSFER_DETAIL_TITLE } from "../../../lib/transfer-detail-title";

export const metadata: Metadata = { title: TRANSFER_DETAIL_TITLE };

export default function TransferDetailLayout({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
