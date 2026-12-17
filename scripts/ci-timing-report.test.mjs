import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PHASE_NAMES,
  createTimingTracker,
  formatTimingMarkdown,
  runTimedCommand,
  writeInformationalReport,
} from "./ci-timing-report.mjs";

const tempDirs = [];

function createTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "hyperion-ci-timing-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("CI timing report tracks startup and runtime separately", () => {
  it("reports install, build, browserStartup, and scenario durations as separate metrics", async () => {
    let now = 1000;
    const clock = () => now;
    const tracker = createTimingTracker({ clock });

    await tracker.measure("install", () => {
      now += 1200;
    });
    await tracker.measure("build", () => {
      now += 3400;
    });
    await tracker.measure("browserStartup", () => {
      now += 450;
    });
    await tracker.measureScenario("navigation-smoke", () => {
      now += 820;
    });
    await tracker.measureScenario("bridge-fields", () => {
      now += 680;
    });

    const report = tracker.buildReport({ generatedAt: "2026-12-17T08:00:00.000Z" });
    expect(PHASE_NAMES).toEqual(["install", "build", "browserStartup", "scenario"]);
    expect(report.informational).toBe(true);
    expect(report.preservesFailurePolicy).toBe(true);
    expect(report.metrics).toEqual({
      installMs: 1200,
      buildMs: 3400,
      browserStartupMs: 450,
      scenarioMs: 1500,
      totalMs: 6550,
    });
    expect(report.scenarios).toEqual([
      { name: "navigation-smoke", durationMs: 820, status: "passed", attempts: 1 },
      { name: "bridge-fields", durationMs: 680, status: "passed", attempts: 1 },
    ]);

    const markdown = formatTimingMarkdown(report);
    expect(markdown).toContain("Frontend CI timing report (informational)");
    expect(markdown).toContain("| Install | 1200 |");
    expect(markdown).toContain("| Build | 3400 |");
    expect(markdown).toContain("| Browser startup | 450 |");
    expect(markdown).toContain("| Scenario runtime | 1500 |");
    expect(markdown).toContain("| navigation-smoke | passed | 1 | 820 |");
  });

  it("preserves existing failure and retry policy without swallowing errors", async () => {
    let now = 0;
    const tracker = createTimingTracker({ clock: () => now });
    const failure = new Error("scenario assertion failed");

    await expect(
      tracker.measureScenario(
        "failing-scenario",
        () => {
          now += 250;
          throw failure;
        },
        { attempts: 2 },
      ),
    ).rejects.toThrow("scenario assertion failed");

    const report = tracker.buildReport();
    expect(report.metrics.scenarioMs).toBe(250);
    expect(report.scenarios).toEqual([
      { name: "failing-scenario", durationMs: 250, status: "failed", attempts: 2 },
    ]);
  });

  it("keeps command exit codes unchanged when wrapping CI commands", () => {
    let now = 100;
    const spawnImpl = vi.fn(() => {
      now += 500;
      return { status: 2, signal: null };
    });

    const outcome = runTimedCommand("npm", ["run", "test"], {
      spawnImpl,
      clock: () => now,
    });

    expect(spawnImpl).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      durationMs: 500,
      exitCode: 2,
      signal: null,
      status: "failed",
    });
  });

  it("writes informational reports safely and never fails when output paths are unwritable", () => {
    const dir = createTempDir();
    const jsonPath = join(dir, "timing.json");
    const summaryPath = join(dir, "summary.md");
    const tracker = createTimingTracker();
    tracker.recordPhase("install", 500);
    tracker.recordPhase("build", 900);
    tracker.recordPhase("browserStartup", 300);
    tracker.recordPhase("scenario", 400);
    const report = tracker.buildReport();

    const wrote = writeInformationalReport(report, { jsonPath, summaryPath });
    expect(wrote).toEqual({ wroteJson: true, wroteSummary: true });
    expect(JSON.parse(readFileSync(jsonPath, "utf8")).metrics.totalMs).toBe(2100);
    expect(readFileSync(summaryPath, "utf8")).toContain("| Browser startup | 300 |");

    const warn = vi.fn();
    // Passing a directory path as summaryPath forces an EISDIR write error.
    const skipped = writeInformationalReport(report, {
      jsonPath: dir,
      summaryPath: dir,
      logger: { warn },
    });
    expect(skipped).toEqual({ wroteJson: false, wroteSummary: false });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
