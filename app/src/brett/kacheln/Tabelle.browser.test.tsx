// Table tile in real layout (#2888): whether KaTeX denominators are clipped needs a browser, which
// happy-dom is not. Runs in `npm test` where Playwright with Chromium can be required (as
// Loesungsblatt.browser.test.tsx) and is skipped otherwise.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrettElement } from "../../../../typen/BrettElement";
import { TabelleKachel } from "./Tabelle";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const KATEX = require.resolve("katex/dist/katex.min.css");
const katexCss = readFileSync(KATEX, "utf8").replaceAll("url(fonts/", `url(${pathToFileURL(join(KATEX, "../fonts/")).href}`);
const schriftenDir = pathToFileURL(new URL("../../design/schriften/", import.meta.url).pathname).href;
const schriftenCss = lies("../../design/schriften/schriften.css").replaceAll("url(./", `url(${schriftenDir}`);
const CSS = [
  schriftenCss,
  lies("../../design/tokens.css"),
  lies("../../design/base.css"),
  katexCss,
  lies("../brett.css"),
  lies("./standard.css"),
  lies("./graph-tabelle.css"),
].join("\n");
const ORDNER = mkdtempSync(join(tmpdir(), "tabelle-katex-"));

type Page = any;
let chromium: any;
try {
  chromium = require("playwright").chromium;
} catch {
  chromium = undefined;
}

const FOCK_TABELLE: Extract<BrettElement, { art: "tabelle" }> = {
  art: "tabelle",
  id: "01TABELLEFOCK0000000000000",
  x: 2,
  y: 2,
  b: 60,
  h: 24,
  titel: "Vakuum und Fock-Zustand",
  spalten: [{ name: "Größe" }, { name: String.raw`Vakuum $|0\rangle$` }, { name: String.raw`Fock $|n\rangle$` }],
  zeilen: [
    ["Teilchenzahl", "$0$", "$n$"],
    ["Energie", String.raw`$\tfrac12\hbar\omega$`, String.raw`$\left(n+\tfrac12\right)\hbar\omega$`],
    [String.raw`$\hat a$ wirkt`, String.raw`$\hat a|0\rangle=0$`, String.raw`$\hat a|n\rangle=\sqrt{n}\,|n-1\rangle$`],
    ["Erzeugung", "Grundzustand", String.raw`$|n\rangle=\dfrac{(\hat a^\dagger)^n}{\sqrt{n!}}|0\rangle$`],
  ],
};

async function zeige(page: Page, el: Extract<BrettElement, { art: "tabelle" }>, style: Record<string, string | number>) {
  const html = renderToStaticMarkup(<TabelleKachel el={el} style={style} />);
  const datei = join(ORDNER, `${el.id}.html`);
  writeFileSync(
    datei,
    `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body style="margin:0;background:var(--paper)">` +
      `<div class="brett"><div class="brett-raum"><div class="brett-welt" style="transform:translate(16px,16px) scale(1.06)">${html}</div></div></div></body></html>`,
  );
  await page.goto(pathToFileURL(datei).href);
  await page.evaluate(() => document.fonts.ready);
}

describe.skipIf(!chromium)("Tabelle im Browser (#2888)", () => {
  let browser: any;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  it("keeps the full \\sqrt{n!} denominator inside .brett-tabelle-inhalt without vertical overflow", async () => {
    await zeige(page, FOCK_TABELLE, { left: 20, top: 20, width: "600px", minHeight: "240px" });
    const mess = await page.evaluate(() => {
      const inhalt = document.querySelector<HTMLElement>(".brett-tabelle-inhalt")!;
      const ir = inhalt.getBoundingClientRect();
      const sqrt = inhalt.querySelector(".katex .mfrac .sqrt")!.getBoundingClientRect();
      let maxBottom = -Infinity;
      for (const node of inhalt.querySelectorAll("tbody tr:last-child td:last-child .katex *")) {
        if (node.closest(".katex-mathml")) continue;
        const r = node.getBoundingClientRect();
        const cs = getComputedStyle(node);
        if (r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none") {
          maxBottom = Math.max(maxBottom, r.bottom);
        }
      }
      return {
        scrollH: inhalt.scrollHeight,
        clientH: inhalt.clientHeight,
        sqrtBottom: sqrt.bottom,
        deepestBottom: maxBottom,
        inhaltBottom: ir.bottom,
      };
    });
    expect(mess.scrollH).toBeLessThanOrEqual(mess.clientH);
    expect(mess.sqrtBottom).toBeLessThanOrEqual(mess.inhaltBottom);
    expect(mess.deepestBottom).toBeLessThanOrEqual(mess.inhaltBottom);
  });

  it("lets inline formulas wrap naturally with surrounding text in narrow cells", async () => {
    const schmal: Extract<BrettElement, { art: "tabelle" }> = {
      ...FOCK_TABELLE,
      id: "01TABELLESCHMAL00000000000",
      b: 28,
      h: 18,
      spalten: [{ name: "Nr" }, { name: "Formel" }],
      zeilen: [[1, "Text $a + b + c = d + e + f$ weiter"]],
    };
    await zeige(page, schmal, { left: 20, top: 20, width: "280px", minHeight: "180px" });
    const katexRects = await page.evaluate(() => document.querySelector(".brett-tabelle tbody td:nth-child(2) .katex")!.getClientRects().length);
    expect(katexRects).toBeGreaterThan(1);
  });
});
