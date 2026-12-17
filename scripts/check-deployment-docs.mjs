import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REQUIRED_API_ROUTES = ["/api/cctp-fee", "/api/deployment", "/api/relay-fee"];
const REQUIRED_PAGE_ROUTES = ["/", "/recover", "/transfers"];

/**
 * Parse the configured Next.js output mode from next.config.ts.
 * Returns "standalone", "export", or "default" when no output key is set.
 */
export function readBuildOutputMode(nextConfigSource) {
  const withoutComments = nextConfigSource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  const match = /\boutput\s*:\s*["'`](standalone|export)["'`]/.exec(withoutComments);
  return match ? match[1] : "default";
}

/**
 * Extract documented npm commands from markdown prose and fenced bash/sh code blocks.
 */
export function extractDocumentedCommands(markdown) {
  const found = new Set();
  const pattern = /\bnpm\s+(?:ci|run\s+[a-zA-Z0-9:_-]+)\b/g;
  for (const match of markdown.matchAll(pattern)) {
    found.add(match[0].replace(/\s+/g, " ").trim());
  }
  return [...found].sort();
}

/**
 * Walk src/app to discover public page routes and server API routes.
 */
export function discoverAppRoutes(appDir) {
  const pages = new Set();
  const apiRoutes = new Set();

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const rel = relative(appDir, full).split(sep).join("/");
      if (rel === "page.tsx" || rel === "page.ts") {
        pages.add("/");
      } else if (rel.endsWith("/page.tsx") || rel.endsWith("/page.ts")) {
        pages.add(`/${rel.replace(/\/page\.tsx?$/, "")}`);
      } else if (rel.endsWith("/route.ts") || rel.endsWith("/route.tsx")) {
        apiRoutes.add(`/${rel.replace(/\/route\.tsx?$/, "")}`);
      }
    }
  }

  if (existsSync(appDir)) {
    walk(appDir);
  }

  return {
    pages: [...pages].sort(),
    apiRoutes: [...apiRoutes].sort(),
  };
}

/**
 * Inspect a local Next.js build output directory without running any deployment.
 */
export function inspectFixtureBuild(buildDir) {
  const result = {
    buildDir,
    exists: existsSync(buildDir),
    manifestFile: null,
    routes: [],
    hasStandaloneServer: existsSync(join(buildDir, "standalone", "server.js")),
  };

  if (!result.exists) return result;

  const appPathManifest = join(buildDir, "app-path-routes-manifest.json");
  const serverAppPathManifest = join(buildDir, "server", "app-path-routes-manifest.json");
  const routesManifest = join(buildDir, "routes-manifest.json");

  if (existsSync(appPathManifest)) {
    const parsed = JSON.parse(readFileSync(appPathManifest, "utf8"));
    result.manifestFile = relative(buildDir, appPathManifest).split(sep).join("/");
    result.routes = [...new Set(Object.values(parsed))].sort();
  } else if (existsSync(serverAppPathManifest)) {
    const parsed = JSON.parse(readFileSync(serverAppPathManifest, "utf8"));
    result.manifestFile = relative(buildDir, serverAppPathManifest).split(sep).join("/");
    result.routes = [...new Set(Object.values(parsed))].sort();
  } else if (existsSync(routesManifest)) {
    const parsed = JSON.parse(readFileSync(routesManifest, "utf8"));
    result.manifestFile = relative(buildDir, routesManifest).split(sep).join("/");
    const staticRoutes = (parsed.staticRoutes ?? []).map((item) => item.page);
    const dynamicRoutes = (parsed.dynamicRoutes ?? []).map((item) => item.page);
    result.routes = [...new Set([...staticRoutes, ...dynamicRoutes])].sort();
  }

  return result;
}

/**
 * Collect host-specific deployment exceptions documented in the repository.
 */
export function collectHostExceptions({ readme, vercelConfig, outputMode }) {
  const exceptions = [];

  if (vercelConfig) {
    const details = [];
    if (vercelConfig.buildCommand) {
      details.push(
        `buildCommand is "${vercelConfig.buildCommand}" (skips post-build bundle analyzer)`,
      );
    }
    if (vercelConfig.git?.deploymentEnabled === false) {
      details.push("automatic Git deployments are disabled in vercel.json");
    }
    exceptions.push({
      host: "Vercel",
      documented: /Vercel runs the production Next build without the post-build analyzer/i.test(
        readme,
      ),
      summary: details.join("; ") || "Vercel Next.js server adapter",
    });
  }

  exceptions.push({
    host: "Static-only hosts",
    documented:
      /static-only host/i.test(readme) &&
      /static export cannot serve these endpoints/i.test(readme),
    summary:
      "Static export cannot serve /api/relay-fee or /api/cctp-fee; read-only history, public metadata and saved source-status recovery remain available while priced signing stays unavailable.",
  });

  exceptions.push({
    host: "Self-hosted Next.js server",
    documented:
      outputMode === "standalone"
        ? /standalone\/server\.js/i.test(readme)
        : /requires a Next\.js server/i.test(readme),
    summary:
      outputMode === "standalone"
        ? "Configured for output: standalone; serve via .next/standalone/server.js."
        : "Configured for default Next.js server output (.next); serve via npm run build and npm run start rather than .next/standalone/server.js.",
  });

  return exceptions;
}

/**
 * Validate documented deployment commands, expected public routes, build output mode,
 * and host-specific exceptions against a local fixture build without making deployments.
 */
export function validateDeploymentDocs({
  rootDir = ROOT,
  buildDir = join(rootDir, ".next"),
  readmePath = join(rootDir, "README.md"),
  nextConfigPath = join(rootDir, "next.config.ts"),
  packageJsonPath = join(rootDir, "package.json"),
  vercelConfigPath = join(rootDir, "vercel.json"),
  appDir = join(rootDir, "src", "app"),
  requireBuildDir = true,
} = {}) {
  const errors = [];
  const warnings = [];

  const readme = readFileSync(readmePath, "utf8");
  const nextConfigSource = readFileSync(nextConfigPath, "utf8");
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const vercelConfig = existsSync(vercelConfigPath)
    ? JSON.parse(readFileSync(vercelConfigPath, "utf8"))
    : null;

  const outputMode = readBuildOutputMode(nextConfigSource);
  const documentedCommands = extractDocumentedCommands(readme);
  const scripts = pkg.scripts ?? {};
  const missingCommands = [];

  for (const command of documentedCommands) {
    if (command === "npm ci") continue;
    const scriptName = command.replace(/^npm run /, "");
    if (!Object.prototype.hasOwnProperty.call(scripts, scriptName)) {
      missingCommands.push(command);
      errors.push(`Documented command "${command}" is missing from package.json scripts.`);
    }
  }

  const discovered = discoverAppRoutes(appDir);
  const expectedRoutes = [
    ...new Set([
      ...REQUIRED_PAGE_ROUTES,
      ...REQUIRED_API_ROUTES,
      ...discovered.pages,
      ...discovered.apiRoutes,
    ]),
  ].sort();

  if (outputMode === "export") {
    errors.push(
      'next.config.ts configures output: "export", which conflicts with live server API routes (/api/relay-fee, /api/cctp-fee, /api/deployment).',
    );
  }

  const docsClaimStandaloneServer = /node\s+\.next\/standalone\/server\.js/i.test(readme);
  if (outputMode === "default" && docsClaimStandaloneServer) {
    errors.push(
      'Documentation instructs running standalone output, but next.config.ts does not set output: "standalone".',
    );
  }
  if (outputMode === "standalone" && !/standalone\/server\.js/i.test(readme)) {
    errors.push(
      'next.config.ts configures output: "standalone", but deployment docs do not document .next/standalone/server.js.',
    );
  }

  for (const apiRoute of REQUIRED_API_ROUTES) {
    if (!discovered.apiRoutes.includes(apiRoute)) {
      errors.push(`Expected server API route "${apiRoute}" was not found under src/app.`);
    }
    if (!readme.includes(apiRoute)) {
      errors.push(`Expected server API route "${apiRoute}" is not documented in README.md.`);
    }
  }

  const fixtureBuild = inspectFixtureBuild(buildDir);
  if (!fixtureBuild.exists) {
    const message = `Local fixture build directory "${buildDir}" does not exist. Run "npm run build" first or pass --build-dir.`;
    if (requireBuildDir) errors.push(message);
    else warnings.push(message);
  } else {
    if (!fixtureBuild.manifestFile) {
      errors.push(
        `Local fixture build at "${buildDir}" is missing app-path-routes-manifest.json and routes-manifest.json.`,
      );
    } else {
      for (const route of expectedRoutes) {
        if (!fixtureBuild.routes.includes(route)) {
          errors.push(
            `Expected public route "${route}" is missing from local fixture build (${fixtureBuild.manifestFile}).`,
          );
        }
      }
    }
    if (outputMode === "standalone" && !fixtureBuild.hasStandaloneServer) {
      errors.push(
        `next.config.ts sets output: "standalone", but "${join(buildDir, "standalone", "server.js")}" was not found in the local fixture build.`,
      );
    }
    if (outputMode === "default" && fixtureBuild.hasStandaloneServer) {
      warnings.push(
        "Found stale .next/standalone/server.js even though next.config.ts uses default server output.",
      );
    }
  }

  const hostExceptions = collectHostExceptions({ readme, vercelConfig, outputMode });
  for (const exception of hostExceptions) {
    if (!exception.documented) {
      errors.push(
        `Host-specific exception for "${exception.host}" is not documented in README.md.`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    outputMode,
    commands: {
      documented: documentedCommands,
      missing: missingCommands,
    },
    routes: {
      expected: expectedRoutes,
      discovered,
      fixtureBuild: fixtureBuild.routes,
      manifestFile: fixtureBuild.manifestFile,
    },
    hostExceptions,
    errors,
    warnings,
  };
}

/**
 * Format a concise report showing build output mode, validated routes, and host-specific exceptions.
 */
export function formatDeploymentDocsReport(report) {
  const lines = [
    `Deployment docs check: ${report.ok ? "PASS" : "FAIL"} (no deployments executed)`,
    `  Configured build output: ${report.outputMode}`,
    `  Documented npm commands checked: ${report.commands.documented.length}`,
    `  Expected public routes checked: ${report.routes.expected.join(", ")}`,
    "  Host-specific exceptions:",
  ];
  for (const exception of report.hostExceptions) {
    lines.push(
      `    - ${exception.host} [${exception.documented ? "documented" : "missing"}]: ${exception.summary}`,
    );
  }
  if (report.warnings.length > 0) {
    lines.push("  Warnings:");
    for (const warning of report.warnings) lines.push(`    - ${warning}`);
  }
  if (report.errors.length > 0) {
    lines.push("  Errors:");
    for (const error of report.errors) lines.push(`    - ${error}`);
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const options = { json: false, buildDir: join(ROOT, ".next") };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      options.json = true;
    } else if (arg === "--build-dir" && argv[i + 1]) {
      options.buildDir = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseCliArgs(process.argv.slice(2));
  const report = validateDeploymentDocs({ buildDir: options.buildDir });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatDeploymentDocsReport(report));
  }
  if (!report.ok) process.exit(1);
}
