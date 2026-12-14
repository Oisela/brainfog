// Measures the frame time of every applet in a vault (AP1, standard: 60 fps). Each applet runs a
// few seconds headless in Chromium with the kit, as in the app frame but without its sandbox;
// every requestAnimationFrame callback is timed. The verdict uses the 95th percentile, because a
// headless browser caps the frame rate at the display rate and only the script time tells:
//   over 20 ms (under 50 fps) -> warnung, over 33 ms (under 30 fps) -> zu langsam (exit code 1).
// Applets without a running time (no `anim`) draw only on a change and get no frame time.
//
// Needs Playwright with Chromium (preinstalled in the Claude Code cloud; not an app dependency):
//   NODE_PATH=$(npm root -g) node scripts/applets-messen.mjs <vault> [--sekunden 3]
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WARNUNG_MS = 1000 / 50;
const ZU_LANGSAM_MS = 1000 / 30;

const args = process.argv.slice(2);
const vault = args.find((a) => !a.startsWith("--"));
const sIdx = args.indexOf("--sekunden");
const sekunden = sIdx >= 0 ? Number(args[sIdx + 1]) : 3;
if (!vault || !(sekunden > 0)) {
  console.error("Aufruf: node scripts/applets-messen.mjs <vault> [--sekunden 3]");
  process.exit(2);
}
const { chromium } = createRequire(import.meta.url)("playwright");
const kit = join(dirname(fileURLToPath(import.meta.url)), "../app/src/applet/kit");
const ordner = join(vault, "applets");

function seite(meta) {
  // Parse and re-serialize so meta.json cannot inject arbitrary JS or break out of <script>.
  const m = JSON.stringify(JSON.parse(meta))
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/kit.css">
<style>html,body{height:100%;margin:0}</style></head><body>
<script>window.__APPLET_META__=${m}</script><script src="/kit.js"></script><script src="/applet.js"></script></body></html>`;
}

const browser = await chromium.launch();
const zeilen = [];
try {
  for (const key of readdirSync(ordner).sort()) {
    const dir = join(ordner, key);
    if (!existsSync(join(dir, "applet.js")) || !existsSync(join(dir, "meta.json"))) continue;
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const fehler = [];
    page.on("pageerror", (e) => fehler.push(String(e.message ?? e)));
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      const m = (window.__messung = { an: false, ms: [] });
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          const a = performance.now();
          cb(t);
          if (m.an) m.ms.push(performance.now() - a);
        });
    });
    const dateien = {
      "/": ["text/html", seite(readFileSync(join(dir, "meta.json"), "utf8"))],
      "/kit.js": ["text/javascript", readFileSync(join(kit, "applet-kit.js"))],
      "/kit.css": ["text/css", readFileSync(join(kit, "applet-kit.css"))],
      "/applet.js": ["text/javascript", readFileSync(join(dir, "applet.js"))],
    };
    // The applet gets no network, as in the frame: only these four files answer.
    await page.route("**/*", (r) => {
      const d = dateien[new URL(r.request().url()).pathname];
      return d ? r.fulfill({ contentType: d[0], body: d[1] }) : r.abort();
    });
    await page.goto("http://applet.invalid/");
    await page.evaluate(() =>
      window.postMessage({ protokoll: 1, typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de", bewegung: "an" }, "*"),
    );
    await page.waitForTimeout(500);
    await page.evaluate(() => (window.__messung.an = true));
    await page.waitForTimeout(sekunden * 1000);
    const r = await page.evaluate(() => {
      const ms = window.__messung.ms.slice().sort((a, b) => a - b);
      return {
        bilder: ms.length,
        p95: ms.length ? ms[Math.floor(ms.length * 0.95)] : 0,
        elemente: document.getElementsByTagName("*").length,
      };
    });
    await page.close();
    const urteil = fehler.length ? "fehler" : r.p95 > ZU_LANGSAM_MS ? "zu langsam" : r.p95 > WARNUNG_MS ? "warnung" : "ok";
    zeilen.push({ key, ...r, urteil, fehler: fehler[0] ?? "" });
  }
} finally {
  await browser.close();
}

zeilen.sort((a, b) => b.p95 - a.p95);
console.log("applet\tbilder/s\tp95 ms\telemente\turteil");
for (const z of zeilen) {
  const fps = z.bilder ? (z.bilder / sekunden).toFixed(0) : "-";
  console.log(`${z.key}\t${fps}\t${z.p95.toFixed(1)}\t${z.elemente}\t${z.urteil}${z.fehler ? ` (${z.fehler.slice(0, 80)})` : ""}`);
}
process.exit(zeilen.some((z) => z.urteil === "zu langsam") ? 1 : 0);
