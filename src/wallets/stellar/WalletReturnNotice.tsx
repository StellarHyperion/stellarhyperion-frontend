"use client";

import type { WalletReturnNotice as WalletReturnNoticeValue } from "./return";
import styles from "./WalletReturnNotice.module.css";

export function WalletReturnNotice({
  notice,
  onDismiss,
}: {
  notice: WalletReturnNoticeValue | null;
  onDismiss?: () => void;
}) {
  if (!notice) return null;
  return (
    <div
      className={styles.notice}
      role="status"
      aria-live="polite"
      data-wallet-return={notice.state}
    >
      <strong>{notice.title}</strong>
      <p>{notice.message}</p>
      {onDismiss && (
        <button type="button" className={styles.dismiss} onClick={onDismiss}>
          Dismiss return notice
        </button>
      )}
    </div>
  );
}
