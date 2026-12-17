import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

export const PHASE_NAMES = ["install", "build", "browserStartup", "scenario"];

function normalizeMs(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric);
}

/**
 * Create an informational timing tracker that records install, build, browserStartup,
 * and scenario durations separately while preserving existing retry and failure policy.
 */
export function createTimingTracker({ clock = () => performance.now() } = {}) {
  const phases = [];
  const scenarios = [];

  function recordPhase(name, durationMs, { status = "passed", attempts = 1 } = {}) {
    if (!PHASE_NAMES.includes(name)) {
      throw new Error(
        `Unsupported timing phase "${name}". Choose one of: ${PHASE_NAMES.join(", ")}.`,
      );
    }
    const entry = {
      phase: name,
      durationMs: normalizeMs(durationMs),
      status,
      attempts: Number.isInteger(attempts) && attempts > 0 ? attempts : 1,
    };
    phases.push(entry);
    return entry;
  }

  function recordScenario(name, durationMs, { status = "passed", attempts = 1 } = {}) {
    const entry = {
      name: String(name),
      durationMs: normalizeMs(durationMs),
      status,
      attempts: Number.isInteger(attempts) && attempts > 0 ? attempts : 1,
    };
    scenarios.push(entry);
    return entry;
  }

  async function measure(name, fn, { attempts = 1 } = {}) {
    const start = clock();
    try {
      const value = await fn();
      recordPhase(name, clock() - start, { status: "passed", attempts });
      return value;
    } catch (error) {
      recordPhase(name, clock() - start, { status: "failed", attempts });
      throw error;
    }
  }

  async function measureScenario(name, fn, { attempts = 1 } = {}) {
    const start = clock();
    try {
      const value = await fn();
      const durationMs = clock() - start;
      recordScenario(name, durationMs, { status: "passed", attempts });
      recordPhase("scenario", durationMs, { status: "passed", attempts });
      return value;
    } catch (error) {
      const durationMs = clock() - start;
      recordScenario(name, durationMs, { status: "failed", attempts });
      recordPhase("scenario", durationMs, { status: "failed", attempts });
      throw error;
    }
  }

  function buildReport({ generatedAt = new Date().toISOString() } = {}) {
    const totals = {
      installMs: 0,
      buildMs: 0,
      browserStartupMs: 0,
      scenarioMs: 0,
    };
    for (const entry of phases) {
      totals[`${entry.phase}Ms`] += entry.durationMs;
    }
    const totalMs = totals.installMs + totals.buildMs + totals.browserStartupMs + totals.scenarioMs;
    return {
      informational: true,
      preservesFailurePolicy: true,
      generatedAt,
      metrics: {
        ...totals,
        totalMs,
      },
      phases: [...phases],
      scenarios: [...scenarios],
    };
  }

  return {
    recordPhase,
    recordScenario,
    measure,
    measureScenario,
    buildReport,
  };
}

/**
 * Format an informational Markdown summary suitable for GITHUB_STEP_SUMMARY.
 */
export function formatTimingMarkdown(report) {
  const lines = [
    "### Frontend CI timing report (informational)",
    "",
    "Metrics are informational only and do not alter retry or failure policy.",
    "",
    "| Metric | Duration (ms) |",
    "| --- | ---: |",
    `| Install | ${report.metrics.installMs} |`,
    `| Build | ${report.metrics.buildMs} |`,
    `| Browser startup | ${report.metrics.browserStartupMs} |`,
    `| Scenario runtime | ${report.metrics.scenarioMs} |`,
    `| Total tracked | ${report.metrics.totalMs} |`,
  ];

  if (report.scenarios.length > 0) {
    lines.push(
      "",
      "| Scenario | Status | Attempts | Duration (ms) |",
      "| --- | --- | ---: | ---: |",
    );
    for (const scenario of report.scenarios) {
      lines.push(
        `| ${scenario.name} | ${scenario.status} | ${scenario.attempts} | ${scenario.durationMs} |`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Write JSON and/or Markdown timing summaries without ever failing the calling CI step.
 */
export function writeInformationalReport(
  report,
  { jsonPath = null, summaryPath = null, logger = console } = {},
) {
  let wroteJson = false;
  let wroteSummary = false;

  if (jsonPath) {
    try {
      mkdirSync(dirname(jsonPath), { recursive: true });
      writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      wroteJson = true;
    } catch (error) {
      logger.warn(
        `Informational timing JSON report skipped (${jsonPath}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (summaryPath) {
    try {
      appendFileSync(summaryPath, `${formatTimingMarkdown(report)}\n`, "utf8");
      wroteSummary = true;
    } catch (error) {
      logger.warn(
        `Informational timing summary skipped (${summaryPath}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { wroteJson, wroteSummary };
}

/**
 * Run an existing command, measuring elapsed time while preserving its exact exit status.
 */
export function runTimedCommand(
  command,
  args = [],
  {
    cwd = process.cwd(),
    env = process.env,
    spawnImpl = spawnSync,
    clock = () => performance.now(),
  } = {},
) {
  const start = clock();
  const result = spawnImpl(command, args, { cwd, env, stdio: "inherit" });
  const durationMs = normalizeMs(clock() - start);
  const exitCode = typeof result.status === "number" ? result.status : 1;
  return {
    durationMs,
    exitCode,
    signal: result.signal ?? null,
    status: exitCode === 0 ? "passed" : "failed",
  };
}

function loadExistingReport(jsonPath) {
  if (!jsonPath || !existsSync(jsonPath)) return null;
  try {
    return JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return null;
  }
}

function parseCliArgs(argv) {
  const sepIndex = argv.indexOf("--");
  const flagArgs = sepIndex === -1 ? argv : argv.slice(0, sepIndex);
  const commandArgs = sepIndex === -1 ? [] : argv.slice(sepIndex + 1);
  const options = {
    phase: null,
    scenario: null,
    attempts: 1,
    jsonPath: process.env.HYPERION_TIMING_JSON ?? null,
    summaryPath: process.env.GITHUB_STEP_SUMMARY ?? null,
    command: commandArgs,
  };

  for (let i = 0; i < flagArgs.length; i += 1) {
    const arg = flagArgs[i];
    if (arg === "--phase" && flagArgs[i + 1]) {
      options.phase = flagArgs[i + 1];
      i += 1;
    } else if (arg === "--scenario" && flagArgs[i + 1]) {
      options.scenario = flagArgs[i + 1];
      i += 1;
    } else if (arg === "--attempts" && flagArgs[i + 1]) {
      options.attempts = Number(flagArgs[i + 1]);
      i += 1;
    } else if (arg === "--json" && flagArgs[i + 1]) {
      options.jsonPath = resolve(flagArgs[i + 1]);
      i += 1;
    } else if (arg === "--summary" && flagArgs[i + 1]) {
      options.summaryPath = resolve(flagArgs[i + 1]);
      i += 1;
    }
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseCliArgs(process.argv.slice(2));
  const tracker = createTimingTracker();
  const existing = loadExistingReport(options.jsonPath);
  if (existing && Array.isArray(existing.phases)) {
    for (const entry of existing.phases) {
      if (PHASE_NAMES.includes(entry.phase)) {
        tracker.recordPhase(entry.phase, entry.durationMs, {
          status: entry.status,
          attempts: entry.attempts,
        });
      }
    }
  }
  if (existing && Array.isArray(existing.scenarios)) {
    for (const scenario of existing.scenarios) {
      tracker.recordScenario(scenario.name, scenario.durationMs, {
        status: scenario.status,
        attempts: scenario.attempts,
      });
    }
  }

  let exitCode = 0;
  if (options.command.length > 0 && options.phase) {
    const [cmd, ...args] = options.command;
    const outcome = runTimedCommand(cmd, args);
    tracker.recordPhase(options.phase, outcome.durationMs, {
      status: outcome.status,
      attempts: options.attempts,
    });
    if (options.phase === "scenario" && options.scenario) {
      tracker.recordScenario(options.scenario, outcome.durationMs, {
        status: outcome.status,
        attempts: options.attempts,
      });
    }
    exitCode = outcome.exitCode;
  }

  const report = tracker.buildReport();
  writeInformationalReport(report, {
    jsonPath: options.jsonPath,
    summaryPath: options.summaryPath,
  });
  console.log(formatTimingMarkdown(report));
  process.exit(exitCode);
}
