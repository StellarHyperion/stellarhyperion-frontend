import { describe, expect, it } from "vitest";
import {
  ASSET_MODES,
  CRITICAL_BUDGET_MS,
  CRITICAL_CONTENT,
  isDecorativeAssetRequest,
  SCENE_MARKER,
} from "./browser-sky-assets.mjs";

describe("sky asset regression helpers", () => {
  it("holds back only the decorative artwork", () => {
    expect(isDecorativeAssetRequest("http://127.0.0.1:3100/sky/sky.webp")).toBe(true);
    expect(isDecorativeAssetRequest("http://127.0.0.1:3100/sky/hands.webp")).toBe(true);
    expect(isDecorativeAssetRequest("http://127.0.0.1:3100/")).toBe(false);
    expect(isDecorativeAssetRequest("http://127.0.0.1:3100/_next/static/css/app.css")).toBe(false);
    expect(isDecorativeAssetRequest("http://127.0.0.1:3100/api/relay-fee")).toBe(false);
    expect(isDecorativeAssetRequest("not-a-valid-url")).toBe(false);
  });

  it("covers the copy and controls a visitor needs before the scene settles", () => {
    expect(CRITICAL_CONTENT.map((item) => item.name)).toEqual([
      "From Stellar to your next chain.",
      "Bridge assets",
      "Amount to send",
      "Review transfer",
    ]);
    for (const item of CRITICAL_CONTENT) expect(item.role.length).toBeGreaterThan(0);
  });

  it("checks both a blocked and a delayed artwork fixture", () => {
    expect(ASSET_MODES.map((mode) => mode.name)).toEqual(["blocked", "delayed"]);
    expect(ASSET_MODES[0]).toMatchObject({ abort: true, delayMs: 0 });
    expect(ASSET_MODES[1]?.abort).toBe(false);
    expect(ASSET_MODES[1]?.delayMs ?? 0).toBeGreaterThan(0);
  });

  it("keeps the critical content budget bounded", () => {
    expect(CRITICAL_BUDGET_MS).toBeGreaterThan(0);
    expect(CRITICAL_BUDGET_MS).toBeLessThanOrEqual(5_000);
  });

  it("waits for either renderer signal before comparing layout", () => {
    expect(SCENE_MARKER).toContain('canvas[data-ready="true"]');
    expect(SCENE_MARKER).toContain("svg[data-sky-fallback]");
  });
});
