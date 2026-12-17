import type { StellarWalletId } from "./sdk";

const PROVIDER_NAMES: Record<StellarWalletId, string> = {
  freighter: "Freighter",
  albedo: "Albedo",
  xbull: "xBull",
  lobstr: "LOBSTR",
};

export function walletProviderName(walletId: StellarWalletId): string {
  return PROVIDER_NAMES[walletId];
}

export function WalletProviderLogo({
  walletId,
  decorative = true,
  label,
  size = 20,
  className,
}: {
  walletId: StellarWalletId;
  /**
   * Mark repeated logos paired with visible provider text as decorative (`aria-hidden="true"`).
   * Set `decorative={false}` for standalone informative logos.
   */
  decorative?: boolean;
  label?: string;
  size?: number;
  className?: string;
}) {
  const providerName = walletProviderName(walletId);
  const a11yProps = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": label ?? `${providerName} logo` } as const);

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      data-wallet-logo={walletId}
      className={className}
      {...a11yProps}
    >
      {walletId === "freighter" && (
        <>
          <rect x="3" y="7" width="18" height="12" rx="2" />
          <path d="M7 7V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2" />
          <path d="M3 12h18" />
        </>
      )}
      {walletId === "albedo" && (
        <>
          <circle cx="12" cy="12" r="5" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </>
      )}
      {walletId === "xbull" && (
        <>
          <path d="M5 7c2.5-2 4.5-2 7 0 2.5-2 4.5-2 7 0" />
          <path d="M7 11l5 8 5-8" />
          <path d="M9 11h6" />
        </>
      )}
      {walletId === "lobstr" && (
        <>
          <path d="M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7l7-4z" />
          <path d="M9.5 12l2 2 3.5-4" />
        </>
      )}
    </svg>
  );
}
