// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StellarWalletProvider, useStellarWallet } from "../src/wallets/stellar/context";
import { STELLAR_WALLETS } from "../src/wallets/stellar/sdk";
import { WalletProviderLogo, walletProviderName } from "../src/wallets/stellar/WalletProviderLogo";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("../src/components/common/Dialog", () => ({
  Dialog: ({ title, children }: { title: string; children: ReactNode }) => (
    <div role="dialog" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </div>
  ),
}));

vi.mock("../src/wallets/stellar/capabilities", () => ({
  walletAvailability: vi.fn(async () => "missing_extension" as const),
  walletAvailabilityLabel: (status: string) => status,
}));

vi.mock("../src/wallets/stellar/preference", () => ({
  isRecognizedWalletPreference: () => false,
  readWalletPreference: () => null,
  saveWalletPreference: () => null,
}));

vi.mock("../src/wallets/stellar/return", () => ({
  detectWalletReturn: () => null,
}));

function PickerTrigger() {
  const wallet = useStellarWallet();
  return (
    <button
      type="button"
      onClick={() => {
        void wallet.connect();
      }}
    >
      Open picker
    </button>
  );
}

describe("wallet picker provider logo accessibility", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders visible provider labels with decorative repeated logos and useful accessible names", async () => {
    await act(async () => {
      root.render(
        <StellarWalletProvider>
          <PickerTrigger />
        </StellarWalletProvider>,
      );
    });

    const trigger = container.querySelector("button");
    expect(trigger?.textContent).toBe("Open picker");

    await act(async () => {
      trigger!.click();
    });

    const dialog = container.querySelector('[role="dialog"][aria-label="Connect a Stellar wallet"]');
    expect(dialog).not.toBeNull();

    for (const wallet of STELLAR_WALLETS) {
      const logo = dialog!.querySelector<SVGElement>(`svg[data-wallet-logo="${wallet.id}"]`);
      expect(logo).not.toBeNull();
      expect(logo?.getAttribute("aria-hidden")).toBe("true");
      expect(logo?.getAttribute("role")).toBeNull();
      expect(logo?.getAttribute("aria-label")).toBeNull();

      const button = logo!.closest("button");
      expect(button).not.toBeNull();
      expect(button?.textContent?.trim()).toBe(wallet.name);

      const link = dialog!.querySelector<HTMLAnchorElement>(`a[href="${wallet.url}"]`);
      expect(link).not.toBeNull();
      expect(link?.getAttribute("aria-label")).toBe(`Open ${wallet.name} website`);
    }
  });

  it("supports informative standalone logos and icon-only provider controls with useful names", async () => {
    await act(async () => {
      root.render(
        <div>
          {STELLAR_WALLETS.map((wallet) => (
            <div key={wallet.id}>
              <WalletProviderLogo walletId={wallet.id} decorative={false} />
              <button type="button" aria-label={`Connect ${walletProviderName(wallet.id)}`}>
                <WalletProviderLogo walletId={wallet.id} decorative />
              </button>
            </div>
          ))}
        </div>,
      );
    });

    for (const wallet of STELLAR_WALLETS) {
      const informativeLogo = container.querySelector<SVGElement>(
        `svg[data-wallet-logo="${wallet.id}"][role="img"]`,
      );
      expect(informativeLogo).not.toBeNull();
      expect(informativeLogo?.getAttribute("aria-label")).toBe(`${wallet.name} logo`);
      expect(informativeLogo?.getAttribute("aria-hidden")).toBeNull();

      const iconOnlyButton = container.querySelector<HTMLButtonElement>(
        `button[aria-label="Connect ${wallet.name}"]`,
      );
      expect(iconOnlyButton).not.toBeNull();
      const innerIcon = iconOnlyButton!.querySelector<SVGElement>(
        `svg[data-wallet-logo="${wallet.id}"]`,
      );
      expect(innerIcon?.getAttribute("aria-hidden")).toBe("true");
    }
  });
});
