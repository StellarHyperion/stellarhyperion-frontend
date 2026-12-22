// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";

const control = vi.hoisted(() => ({ fetchHandler: null as ((q: Record<string, string|undefined>) => Promise<TransfersResponse>) | null }));
vi.mock("next/link", async () => { const { createElement } = await import("react"); return { default: (p: any) => createElement("a", { href: p.href, className: p.className, onClick: p.onClick }, p.children) }; });
vi.mock("../src/wallets", () => ({ useStellarWallet: () => ({ address: null }) }));
vi.mock("../src/lib/local-transfers", () => ({ useLocalTransfers: () => null, parseLocalTransfers: () => [] }));
vi.mock("../src/components/bridge/AssetPicker", async () => { const { createElement } = await import("react"); return { CopyableAddress: (p: any) => createElement("span", null, p.value) }; });
vi.mock("../src/lib/visibility-poll", async () => { const React = await import("react"); return { useVisibilityPoll: (task: any, _a: number, _b: number, scope: string) => { const r = React.useRef(task); React.useLayoutEffect(() => { r.current = task; }, [task]); React.useEffect(() => { const c = new AbortController(); setTimeout(() => void r.current(c.signal), 5); return () => c.abort(); }, [scope]); return false; } }; });
vi.mock("../src/api", async (importOriginal) => { const actual = await importOriginal<typeof ApiModule>(); return { ...actual, fetchTransfers: vi.fn((q: any) => control.fetchHandler?.(q) ?? Promise.reject(new Error("x"))), reconcileTransfers: vi.fn(() => Promise.resolve([])) }; });
const { default: TransfersPage } = await import("../src/app/transfers/page");

const ASSET = "0x" + "1".repeat(40);
const ROUTER = "0x" + "4".repeat(40);
function tr(id: string, token: string): FormattedTransfer {
  return { id, stage: "delivered", route: 0, origin: { chain: "stellar-testnet", nonce: id, sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", token, symbol: "USDC", decimals: 7, grossAmount: "10000000", fee: "30000", netAmount: "9970000", block: "100", txHash: id.padEnd(64, "0"), observedAt: "2026-12-17T12:00:00.000Z", router: ROUTER, revision: "b".repeat(64) }, destination: { chain: "sepolia", recipient: "0x" + "a".repeat(40), token: "0x" + "2".repeat(40), symbol: "USDC", decimals: 6, amount: "997000", delivered: true, block: "200", txHash: "0x" + "b".repeat(64), deliveredAt: "2026-12-17T12:00:05.000Z" }, rail: null, claim: null };
}

it("dbg", async () => {
  window.history.replaceState(null, "", `/transfers?asset=${ASSET}&deployment=${ROUTER}`);
  control.fetchHandler = () => Promise.resolve({ transfers: [tr("1".repeat(1), ASSET), tr("2".repeat(1), "0x" + "3".repeat(40))], limit: 20, offset: 0, count: 2, hasMore: false });
  const container = document.createElement("div"); document.body.appendChild(container);
  const root = createRoot(container);
  (window as any).__setOpen = (v: boolean) => { const d = container.querySelector("details") as HTMLDetailsElement; d.open = v; };
  await act(async () => { root.render(<TransfersPage />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const details = container.querySelector("details")!;
  console.log("OPEN BEFORE", details.open, container.innerHTML.length);
  act(() => { details.open = true; });
  console.log("OPEN AFTER", details.open);
  console.log("URLCHECK", JSON.stringify(window.location.search)); console.log("HTMLCHECK", (container.innerHTML.match(/Remove asset filter/g) ?? []).length, (container.innerHTML.match(/Asset filter active/g) ?? []).length, (container.innerHTML.match(/Showing filtered/g) ?? []).length);
  console.log("MARK", (container.innerHTML.match(/<p class="[^"]*claimNote"[^>]*>Showing filtered/g) ?? []).length);
  console.log("MARK", (container.innerHTML.match(/Showing filtered/g) ?? []).length, container.querySelector("[data-filter-summary=\"active\"]")?.textContent);
  process.stdout.write("BTN " + Array.from(container.querySelectorAll("button")).filter((b) => (b.textContent ?? "").includes("Remove asset")).map((b) => b.textContent?.trim()).join("|") + "\n");
  const rb = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Remove asset filter") as HTMLButtonElement | undefined;
  process.stdout.write("RB " + Boolean(rb) + "\n");
  if (rb) act(() => rb.click());
  process.stdout.write("URL " + window.location.search + "\n");
  console.log("TEXT", (container.textContent ?? "").slice(0, 3000));
  act(() => root.unmount());
});
