import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const bridge = readFileSync(join(__dirname, "../src/components/bridge/Bridge.tsx"), "utf8");

describe("Recovery dismiss confirmation across browser navigation", () => {
  it("cancels confirmation and invalidates pending checks on history gestures", () => {
    expect(bridge).toContain('window.addEventListener("popstate", interrupt)');
    expect(bridge).toContain('window.addEventListener("hashchange", interrupt)');
    expect(bridge).toContain("navigationEpoch.current += 1");
    expect(bridge).toContain("setConfirmingCancel(false)");
    expect(bridge).toContain("requestRef.current?.abort()");
    expect(bridge).toContain("epoch === navigationEpoch.current");
  });

  it("requires the original confirmation gesture before dismissing a saved record", () => {
    expect(bridge).toContain("confirmationEpoch.current = navigationEpoch.current");
    expect(bridge).toContain(
      "if (dismiss && confirmationEpoch.current !== navigationEpoch.current)",
    );
    expect(bridge).not.toMatch(/onClick=\{\(\) => \{\s*void resetRecovered\(true\)/);
  });
});
