import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractDocumentedCommands,
  formatDeploymentDocsReport,
  readBuildOutputMode,
  validateDeploymentDocs,
} from "./check-deployment-docs.mjs";

const tempDirs = [];

function createTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFixtureBuild(routes, { standalone = false } = {}) {
  const buildDir = createTempDir("hyperion-fixture-build-");
  writeFileSync(join(buildDir, "app-path-routes-manifest.json"), JSON.stringify(routes, null, 2));
  if (standalone) {
    mkdirSync(join(buildDir, "standalone"), { recursive: true });
    writeFileSync(join(buildDir, "standalone", "server.js"), "// fixture server\n");
  }
  return buildDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("deployment docs match configured build output", () => {
  it("parses default, standalone, and export Next.js output modes", () => {
    expect(readBuildOutputMode("const nextConfig = { reactStrictMode: true };")).toBe("default");
    expect(readBuildOutputMode('const nextConfig = { output: "standalone" };')).toBe("standalone");
    expect(readBuildOutputMode("const nextConfig = { output: 'export' };")).toBe("export");
    expect(
      readBuildOutputMode('// output: "standalone"\nconst nextConfig = { reactStrictMode: true };'),
    ).toBe("default");
  });

  it("extracts documented npm commands from markdown", () => {
    const commands = extractDocumentedCommands(
      "Run `npm ci`, `npm run build`, `npm run start`, and `npm run check`.",
    );
    expect(commands).toEqual(["npm ci", "npm run build", "npm run check", "npm run start"]);
  });

  it("passes against repository docs and a matching local fixture build", () => {
    const buildDir = createFixtureBuild({
      "/page": "/",
      "/recover/page": "/recover",
      "/transfers/page": "/transfers",
      "/transfers/[txHash]/page": "/transfers/[txHash]",
      "/api/cctp-fee/route": "/api/cctp-fee",
      "/api/deployment/route": "/api/deployment",
      "/api/relay-fee/route": "/api/relay-fee",
    });

    const report = validateDeploymentDocs({ buildDir });
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.outputMode).toBe("default");
    expect(report.commands.missing).toEqual([]);
    expect(report.routes.expected).toEqual(
      expect.arrayContaining([
        "/",
        "/recover",
        "/transfers",
        "/transfers/[txHash]",
        "/api/cctp-fee",
        "/api/deployment",
        "/api/relay-fee",
      ]),
    );
    expect(report.hostExceptions.map((item) => item.host)).toEqual([
      "Vercel",
      "Static-only hosts",
      "Self-hosted Next.js server",
    ]);
    expect(report.hostExceptions.every((item) => item.documented)).toBe(true);

    const formatted = formatDeploymentDocsReport(report);
    expect(formatted).toContain("Deployment docs check: PASS (no deployments executed)");
    expect(formatted).toContain("Host-specific exceptions:");
    expect(formatted).toContain("Vercel [documented]");
    expect(formatted).toContain("Static-only hosts [documented]");
  });

  it("reports missing public routes in the local fixture build", () => {
    const buildDir = createFixtureBuild({
      "/page": "/",
      "/transfers/page": "/transfers",
    });

    const report = validateDeploymentDocs({ buildDir });
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Expected public route "/recover" is missing'),
        expect.stringContaining('Expected public route "/api/relay-fee" is missing'),
        expect.stringContaining('Expected public route "/api/cctp-fee" is missing'),
      ]),
    );
  });

  it("fails when documented npm commands or build output mode drift from config", () => {
    const workspace = createTempDir("hyperion-drift-");
    const readmePath = join(workspace, "README.md");
    const nextConfigPath = join(workspace, "next.config.ts");
    const packageJsonPath = join(workspace, "package.json");
    const buildDir = createFixtureBuild({
      "/page": "/",
      "/recover/page": "/recover",
      "/transfers/page": "/transfers",
      "/transfers/[txHash]/page": "/transfers/[txHash]",
      "/api/cctp-fee/route": "/api/cctp-fee",
      "/api/deployment/route": "/api/deployment",
      "/api/relay-fee/route": "/api/relay-fee",
    });

    writeFileSync(
      readmePath,
      [
        "# Hyperion",
        "Run `npm run nonexistent-deploy` and `node .next/standalone/server.js`.",
        "Routes: /api/relay-fee /api/cctp-fee /api/deployment",
      ].join("\n"),
    );
    writeFileSync(nextConfigPath, 'export default { output: "export" };\n');
    writeFileSync(packageJsonPath, JSON.stringify({ scripts: { build: "next build" } }));

    const report = validateDeploymentDocs({
      buildDir,
      readmePath,
      nextConfigPath,
      packageJsonPath,
      vercelConfigPath: join(workspace, "vercel.json"),
    });

    expect(report.ok).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'Documented command "npm run nonexistent-deploy" is missing from package.json scripts.',
        ),
        expect.stringContaining('next.config.ts configures output: "export"'),
      ]),
    );
  });

  it("checks standalone server artifact when output: standalone is configured", () => {
    const workspace = createTempDir("hyperion-standalone-");
    const readmePath = join(workspace, "README.md");
    const nextConfigPath = join(workspace, "next.config.ts");
    const packageJsonPath = join(workspace, "package.json");
    const buildDirWithoutServer = createFixtureBuild({
      "/page": "/",
      "/recover/page": "/recover",
      "/transfers/page": "/transfers",
      "/transfers/[txHash]/page": "/transfers/[txHash]",
      "/api/cctp-fee/route": "/api/cctp-fee",
      "/api/deployment/route": "/api/deployment",
      "/api/relay-fee/route": "/api/relay-fee",
    });

    writeFileSync(
      readmePath,
      [
        "# Hyperion",
        "Run `npm run build` then `node .next/standalone/server.js`.",
        "Static-only host note: static export cannot serve these endpoints.",
        "Routes: /api/relay-fee /api/cctp-fee /api/deployment",
      ].join("\n"),
    );
    writeFileSync(nextConfigPath, 'export default { output: "standalone" };\n');
    writeFileSync(packageJsonPath, JSON.stringify({ scripts: { build: "next build" } }));

    const missingServerReport = validateDeploymentDocs({
      buildDir: buildDirWithoutServer,
      readmePath,
      nextConfigPath,
      packageJsonPath,
      vercelConfigPath: join(workspace, "vercel.json"),
    });
    expect(missingServerReport.ok).toBe(false);
    expect(missingServerReport.errors).toEqual(
      expect.arrayContaining([expect.stringContaining("standalone")]),
    );

    const buildDirWithServer = createFixtureBuild(
      {
        "/page": "/",
        "/recover/page": "/recover",
        "/transfers/page": "/transfers",
        "/transfers/[txHash]/page": "/transfers/[txHash]",
        "/api/cctp-fee/route": "/api/cctp-fee",
        "/api/deployment/route": "/api/deployment",
        "/api/relay-fee/route": "/api/relay-fee",
      },
      { standalone: true },
    );
    const validReport = validateDeploymentDocs({
      buildDir: buildDirWithServer,
      readmePath,
      nextConfigPath,
      packageJsonPath,
      vercelConfigPath: join(workspace, "vercel.json"),
    });
    expect(validReport.ok).toBe(true);
  });
});
