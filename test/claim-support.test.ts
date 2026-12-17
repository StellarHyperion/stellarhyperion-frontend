import { describe, expect, it } from "vitest";
import {
  CLAIM_SUPPORT_NETWORK,
  claimSupportContext,
  claimSupportHref,
  claimSupportSummary,
  verifiedClaimIds,
} from "../src/lib/claim-support";

const wallet = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const recipient = `0x${"a".repeat(40)}`;

describe("claim support public context", () => {
  it("shows which public claim ID and network the user may choose to share", () => {
    const context = claimSupportContext(["42", "9007199254740993"]);
    expect(context).toEqual({
      claimIds: ["42", "9007199254740993"],
      network: CLAIM_SUPPORT_NETWORK,
    });
    const summary = claimSupportSummary(context);
    expect(summary).toContain("42");
    expect(summary).toContain("9007199254740993");
    expect(summary).toContain("Stellar Testnet");
  });

  it("opens the documented GitHub support path with only public context in the link", () => {
    const href = claimSupportHref(claimSupportContext(["42"]));
    const url = new URL(href);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://github.com/StellarHyperion/stellarhyperion-frontend/issues/new",
    );
    expect(url.searchParams.get("template")).toBe("bug_report.yml");
    expect(url.searchParams.get("title")).toBe("Claim support: claim 42 on Stellar Testnet");
    expect(url.href).not.toContain(wallet);
    expect(url.href).not.toContain(recipient);
    expect(url.href.toLowerCase()).not.toContain("file");
  });

  it("shows no claim ID until a chain read or checkpoint verifies one", () => {
    const context = claimSupportContext([]);
    expect(context.claimIds).toEqual([]);
    expect(claimSupportSummary(context)).toBe("no verified public claim ID yet on Stellar Testnet");
    expect(new URL(claimSupportHref(context)).searchParams.get("title")).toBe(
      "Claim support: Stellar Testnet",
    );
  });

  it("keeps only valid unsigned 64-bit claim numbers and removes duplicates", () => {
    expect(
      verifiedClaimIds(["007", 7, 7n, "18446744073709551615", "18446744073709551616"]),
    ).toEqual(["7", "18446744073709551615"]);
    expect(verifiedClaimIds(["claim-1", "-1", "1.5", "", wallet, "1e3"])).toEqual([]);
  });
});
