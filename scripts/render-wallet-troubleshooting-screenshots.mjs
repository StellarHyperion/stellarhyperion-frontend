/**
 * Generates deterministic fake-adapter SVG screenshots for the Testnet wallet
 * setup troubleshooting reference (`docs/testnet-wallet-troubleshooting.md`).
 *
 * Run with: `node scripts/render-wallet-troubleshooting-screenshots.mjs`
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT_DIR = join(ROOT, "docs", "images");

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const SCENARIOS = [
  {
    file: "wallet-troubleshooting-missing-extension.svg",
    title: "Testnet wallet picker showing missing extension recovery",
    desc: "Fake-adapter screenshot of Freighter reporting extension not detected and extension_unavailable recovery guidance.",
    subtitle: "STELLAR TESTNET · FAKE-ADAPTER FIXTURE · MISSING EXTENSION",
    rows: [
      { name: "Freighter", status: "extension not detected", active: true },
      { name: "Albedo", status: "opens a wallet popup", active: false },
      { name: "xBull", status: "opens a wallet popup", active: false },
      { name: "LOBSTR", status: "extension not detected", active: false },
    ],
    alertTitle: "This wallet extension is unavailable.",
    alertAction:
      "Install or reopen the wallet from its official website, then retry the connection.",
    actions: ["Open Freighter website", "Retry Freighter connection", "Choose another wallet"],
    details: "Wallet: Freighter. Network: Stellar Testnet. Category: extension_unavailable.",
  },
  {
    file: "wallet-troubleshooting-unsupported-platform.svg",
    title: "Testnet wallet picker showing unsupported platform state",
    desc: "Fake-adapter screenshot where browser extensions are unavailable here and read-only inspection is offered.",
    subtitle: "STELLAR TESTNET · FAKE-ADAPTER FIXTURE · UNSUPPORTED PLATFORM",
    rows: [
      { name: "Freighter", status: "unavailable here", active: true },
      { name: "Albedo", status: "unavailable here", active: false },
      { name: "xBull", status: "unavailable here", active: false },
      { name: "LOBSTR", status: "unavailable here", active: false },
    ],
    alertTitle: "The wallet could not be connected.",
    alertAction:
      "Use a supported browser for extension signing, or inspect a G... public address in read-only mode.",
    actions: ["Retry Freighter connection", "Choose another wallet"],
    details: "Wallet: Freighter. Network: Stellar Testnet. Category: connection_failed.",
  },
  {
    file: "wallet-troubleshooting-rejected-handshake.svg",
    title: "Testnet wallet picker showing rejected handshake recovery",
    desc: "Fake-adapter screenshot after the user declines the wallet access request.",
    subtitle: "STELLAR TESTNET · FAKE-ADAPTER FIXTURE · REJECTED HANDSHAKE",
    rows: [
      { name: "Freighter", status: "installed", active: true },
      { name: "Albedo", status: "opens a wallet popup", active: false },
      { name: "xBull", status: "opens a wallet popup", active: false },
      { name: "LOBSTR", status: "extension not detected", active: false },
    ],
    alertTitle: "Wallet access was declined.",
    alertAction: "Retry when you are ready to approve access, or choose another wallet.",
    actions: ["Retry Freighter connection", "Choose another wallet"],
    details: "Wallet: Freighter. Network: Stellar Testnet. Category: access_denied.",
  },
  {
    file: "wallet-troubleshooting-wrong-network.svg",
    title: "Testnet wallet picker showing wrong network mismatch recovery",
    desc: "Fake-adapter screenshot when the connected wallet is set to Public instead of Stellar Testnet.",
    subtitle: "STELLAR TESTNET · FAKE-ADAPTER FIXTURE · WRONG NETWORK",
    rows: [
      { name: "Freighter", status: "installed", active: true },
      { name: "Albedo", status: "opens a wallet popup", active: false },
      { name: "xBull", status: "opens a wallet popup", active: false },
      { name: "LOBSTR", status: "extension not detected", active: false },
    ],
    alertTitle: "The wallet is not connected to Stellar Testnet.",
    alertAction: "Switch your wallet to Stellar Testnet, then retry the connection.",
    actions: ["Retry Freighter connection", "Choose another wallet"],
    details: "Wallet: Freighter. Network: Stellar Testnet. Category: network_mismatch.",
  },
];

function renderSvg(scenario) {
  const rowMarkup = scenario.rows
    .map((row, index) => {
      const y = 166 + index * 78;
      const stroke = row.active ? "rgb(112,147,184)" : "rgb(64,84,106)";
      const fill = row.active ? "rgb(32,47,64)" : "rgb(24,35,49)";
      return [
        `<rect x="78" y="${y}" width="1044" height="66" rx="12" fill="${fill}" stroke="${stroke}"/>`,
        `<text x="110" y="${y + 30}" fill="rgb(243,246,251)" font-family="Arial,sans-serif" font-size="20" font-weight="700">${escapeXml(row.name)}</text>`,
        `<text x="110" y="${y + 52}" fill="rgb(159,176,196)" font-family="Arial,sans-serif" font-size="14">${escapeXml(row.status)}</text>`,
        `<text x="1088" y="${y + 38}" text-anchor="end" fill="rgb(174,190,208)" font-family="Arial,sans-serif" font-size="15">Get wallet</text>`,
      ].join("\n");
    })
    .join("\n");

  const actionMarkup = scenario.actions
    .map((label, index) => {
      const x = 104 + index * 276;
      return [
        `<rect x="${x}" y="608" width="260" height="44" rx="10" fill="rgb(39,59,80)" stroke="rgb(88,112,138)"/>`,
        `<text x="${x + 130}" y="635" text-anchor="middle" fill="rgb(243,246,251)" font-family="Arial,sans-serif" font-size="14" font-weight="600">${escapeXml(label)}</text>`,
      ].join("\n");
    })
    .join("\n");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760" role="img" aria-labelledby="title desc">`,
    `<title id="title">${escapeXml(scenario.title)}</title>`,
    `<desc id="desc">${escapeXml(scenario.desc)}</desc>`,
    `<rect width="1200" height="760" fill="rgb(16,23,34)"/>`,
    `<rect x="30" y="25" width="1140" height="710" rx="24" fill="rgb(24,35,49)" stroke="rgb(66,82,103)" stroke-width="2"/>`,
    `<text x="78" y="84" fill="rgb(243,246,251)" font-family="Arial,sans-serif" font-size="28" font-weight="700">Connect a Stellar wallet</text>`,
    `<text x="78" y="116" fill="rgb(159,176,196)" font-family="Arial,sans-serif" font-size="15">${escapeXml(scenario.subtitle)}</text>`,
    `<text x="78" y="144" fill="rgb(174,190,208)" font-family="Arial,sans-serif" font-size="15">Choose a wallet for Stellar Testnet. Your wallet keeps your keys and approves each signature.</text>`,
    rowMarkup,
    `<rect x="78" y="494" width="1044" height="206" rx="14" fill="rgb(44,28,34)" stroke="rgb(176,96,108)"/>`,
    `<text x="104" y="532" fill="rgb(255,196,204)" font-family="Arial,sans-serif" font-size="19" font-weight="700">${escapeXml(scenario.alertTitle)}</text>`,
    `<text x="104" y="564" fill="rgb(243,220,224)" font-family="Arial,sans-serif" font-size="16">${escapeXml(scenario.alertAction)}</text>`,
    actionMarkup,
    `<text x="104" y="680" fill="rgb(197,209,223)" font-family="monospace" font-size="14">${escapeXml(scenario.details)}</text>`,
    `</svg>`,
    "",
  ].join("\n");
}

mkdirSync(OUT_DIR, { recursive: true });
for (const scenario of SCENARIOS) {
  writeFileSync(join(OUT_DIR, scenario.file), renderSvg(scenario), "utf8");
}
console.log(`Generated ${SCENARIOS.length} troubleshooting screenshots in docs/images/`);
