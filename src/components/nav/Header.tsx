"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactElement } from "react";

import { HyperionMark } from "../brand/HyperionMark";
import { useStellarWallet } from "../../wallets/stellar";
import { WalletReturnNotice } from "../../wallets/stellar/WalletReturnNotice";
import { StellarWalletButton } from "../wallet";
import styles from "../chrome/Chrome.module.css";

export function Header(): ReactElement {
  const wallet = useStellarWallet();
  const pathname = usePathname();
  const section = pathname.startsWith("/transfers")
    ? "transfers"
    : pathname === "/recover"
      ? "recover"
      : "send";
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <div className={styles.brandGroup}>
          <Link className={styles.brand} href="/">
            <HyperionMark size={26} className={styles.brandMark} label="Hyperion, home" />
            <span className={styles.brandName}>Hyperion</span>
          </Link>
          <nav className={styles.navLinks} aria-label="Main navigation" data-section={section}>
            <Link
              className={styles.navLink}
              href="/"
              aria-current={section === "send" ? "page" : undefined}
            >
              Bridge
            </Link>
            <Link
              className={styles.navLink}
              href="/transfers"
              aria-current={section === "transfers" ? "page" : undefined}
            >
              Activity
            </Link>
            <Link
              className={styles.navLink}
              href="/recover"
              prefetch={false}
              aria-current={section === "recover" ? "page" : undefined}
            >
              Recover
            </Link>
          </nav>
        </div>
        <div className={styles.actions}>
          <StellarWalletButton />
        </div>
      </div>
      {wallet.walletReturn?.state === "connected" && (
        <div className={styles.returnNotice}>
          <WalletReturnNotice notice={wallet.walletReturn} onDismiss={wallet.clearWalletReturn} />
        </div>
      )}
    </header>
  );
}
