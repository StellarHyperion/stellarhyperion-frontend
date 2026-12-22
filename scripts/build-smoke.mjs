/**
 * Post-build smoke check for the production bundle.
 *
 * Verifies that the server output for the three UI routes (Bridge /, Activity /transfers,
 * Recover /recover) and the two fee API routes exists in the build manifest, and that none of
 * the .nft.json file traces accidentally require TypeScript source files (.ts, .tsx) that only
 * belong in the development compile step.
 *
 * Run after `npm run build` or directly:
 *   node scripts/build-smoke.mjs
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUILD = join(ROOT, ".next");

const REQUIRED_ROUTES = [
  { label: "Bridge (landing)", path: "server/app/page.js" },
  { label: "Activity (transfers list)", path: "server/app/transfers/page.js" },
  { label: "Recover", path: "server/app/recover/page.js" },
  { label: "Relay fee API", path: "server/app/api/relay-fee/route.js" },
  { label: "CCTP fee API", path: "server/app/api/cctp-fee/route.js" },
];

// Source-only extensions that must never appear in a production server trace.
const SOURCE_ONLY = /\.(ts|tsx)$/;

function walkNft(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkNft(full, out);
    } else if (entry.endsWith(".nft.json")) {
      out.push(full);
    }
  }
  return out;
}

function checkBuild() {
  const errors = [];

  if (!existsSync(BUILD)) {
    errors.push(`Build directory ${BUILD} does not exist. Run npm run build first.`);
    return errors;
  }

  // 1. Check that every required route output exists.
  for (const { label, path } of REQUIRED_ROUTES) {
    const full = join(BUILD, path);
    if (!existsSync(full)) {
      errors.push(`Missing ${label} at .next/${path}`);
    }
  }

  // 2. Scan every .nft.json and reject any file trace that includes a TypeScript source file.
  //    A reference to a .ts or .tsx file inside the production trace means the bundler emitted
  //    a require() for a source-only module instead of its compiled counterpart.
  const nftFiles = walkNft(join(BUILD, "server"));
  for (const nftPath of nftFiles) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(nftPath, "utf8"));
    } catch {
      errors.push(`Could not parse ${relative(ROOT, nftPath)}`);
      continue;
    }
    const files = Array.isArray(manifest.files) ? manifest.files : [];
    for (const file of files) {
      if (SOURCE_ONLY.test(file)) {
        errors.push(
          `Source file in production trace: ${relative(ROOT, nftPath)} references ${file}`,
        );
      }
    }
  }

  return errors;
}

const errors = checkBuild();
if (errors.length > 0) {
  console.error(`Build smoke check failed: ${errors.length} problem(s)\n`);
  for (const error of errors) {
    console.error(`  ${error}`);
  }
  process.exit(1);
}

const nftCount = walkNft(join(BUILD, "server")).length;
console.log(
  `Build smoke check passed: ${REQUIRED_ROUTES.length} routes present, ${nftCount} .nft.json traces clean (no source-only requires).`,
);
