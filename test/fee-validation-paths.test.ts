import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/relay-fee/route";
import {
  feeRequestIssue,
  FeeRequestValidationError,
  validateFeeRequest,
} from "../src/lib/fee-request-guard";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fee request field paths", () => {
  it("keeps malformed and unsupported query fields on distinct codes", () => {
    const unsupported = captureIssue(new Request("http://localhost/api/cctp-fee?token=USDC"), [
      "destination",
    ]);
    const malformed = captureIssue(
      new Request("http://localhost/api/cctp-fee?destination=sepolia&destination=sepolia"),
      ["destination"],
    );

    expect(unsupported).toEqual({ code: "UNSUPPORTED_QUERY_PARAMETER", field: "query" });
    expect(malformed).toEqual({ code: "MALFORMED_QUERY_PARAMETER", field: "query.destination" });
    expect(unsupported.code).not.toBe(malformed.code);
  });

  it("reports a bounded path for an empty or oversized known field", () => {
    expect(
      captureIssue(new Request("http://localhost/api/cctp-fee?destination="), ["destination"]),
    ).toEqual({ code: "MALFORMED_QUERY_PARAMETER", field: "query.destination" });
    expect(
      captureIssue(new Request(`http://localhost/api/cctp-fee?destination=${"a".repeat(65)}`), [
        "destination",
      ]),
    ).toEqual({ code: "MALFORMED_QUERY_PARAMETER", field: "query.destination" });
  });

  it("never echoes caller supplied text in a field path", () => {
    const marker = "untrusted-marker";
    const unknown = captureIssue(new Request(`http://localhost/api/cctp-fee?${marker}=1`), [
      "destination",
    ]);
    const oversized = captureIssue(
      new Request(`http://localhost/api/cctp-fee?destination=${marker.repeat(8)}`),
      ["destination"],
    );

    for (const issue of [unknown, oversized]) {
      expect(issue.field).not.toContain(marker);
      expect(issue.code).not.toContain(marker);
    }
  });

  it("accepts a single supported field and leaves the URL intact", () => {
    const url = validateFeeRequest(
      new Request("http://localhost/api/cctp-fee?destination=base-sepolia"),
      ["destination"],
    );
    expect(url.searchParams.get("destination")).toBe("base-sepolia");
  });

  it("falls back to a bounded query path for an unrecognized validation failure", () => {
    expect(feeRequestIssue(new Error("something else"))).toEqual({
      code: "MALFORMED_QUERY_PARAMETER",
      field: "query",
    });
    expect(
      feeRequestIssue(
        new FeeRequestValidationError("UNSUPPORTED_QUERY_PARAMETER", "query", "unsupported"),
      ),
    ).toEqual({ code: "UNSUPPORTED_QUERY_PARAMETER", field: "query" });
  });
});

describe("relay fee endpoint validation", () => {
  it("rejects an unsupported parameter before reaching the provider", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(new Request("http://localhost/api/relay-fee?token=USDC"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Choose a supported fee request.",
      code: "UNSUPPORTED_QUERY_PARAMETER",
      field: "query",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses a distinct code for a malformed request before reaching the provider", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(new Request(`http://localhost/api/relay-fee?${"a".repeat(2048)}`));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Choose a supported fee request.",
      code: "MALFORMED_QUERY_PARAMETER",
      field: "query",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

function captureIssue(request: Request, allowed: readonly string[]) {
  try {
    validateFeeRequest(request, allowed);
  } catch (error) {
    return feeRequestIssue(error);
  }
  throw new Error("Expected the fee request to be rejected.");
}
