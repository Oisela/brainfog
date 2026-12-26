// The open steps menu of the plan bar in real layout: whether the board's head lies on it, its rows
// are squeezed or it runs out of the board needs a browser, which happy-dom is not. The markup is
// laid by hand with the classes of PunkteLeiste and Uebersicht; the rules are the app's own files.
// Runs where Playwright with Chromium can be required and is skipped otherwise.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const CSS = ["../design/tokens.css", "../design/base.css", "../layout/layout.css", "./lektion.css", "../tutor/tutor-seite.css"].map(lies).join("\n");
// As an engine without anchor positioning (older WebKitGTK) reads it: the line is dropped.
const OHNE_ANKER = CSS.replace(/^.*anchor\(--plan-schritte.*$/m, "");

let chromium: any;
try {
  chromium = require("playwright").chromium;
} catch {
  chromium = undefined;
}

const zeile = (klasse: string, text: string) =>
  `<button type="button" role="menuitem" class="${klasse}"><span class="plan-menue-nr">1</span><span class="plan-menue-titel">${text}</span></button>`;
const seite = (schritte: number, titel: string, cortex: string) =>
  `<section class="tutor-whiteboard mit-plan"><div class="plan-uebersicht"><span class="plan-ort"><span class="plan-titel">${titel}</span><span class="plan-cortex">${cortex}</span></span>` +
  `<div class="plan-schritte"><button type="button" class="plan-schritt aktuell">1</button><div class="plan-menue" role="menu">` +
  `<div class="plan-menue-gruppe">${zeile("plan-menue-zeile", "Gedämpfte Schwingung: Abklingkonstante, Güte und Dekrement")}</div>`.repeat(schritte) +
  zeile("plan-menue-zeile", "Neu erstellen (anderes Modell …)") +
  `<button type="button" role="menuitem" class="plan-menue-ab">Lektion abbrechen</button></div></div></div>` +
  `<div class="wb-kopf"><div class="wb-kopf-teil">Mechanik / Schwingungen und Wellen</div><div class="wb-werkzeuge">${`<button type="button" class="mit-symbol">x</button>`.repeat(9)}</div></div></section>`;

describe.skipIf(!chromium)("Schritte-Menü der Plan-Leiste im Browser", () => {
  let browser: any;
  let page: any;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  const kurz = ["Schwingungen und Wellen", "Mechanik"];
  // With few steps a long name leaves the steps far to the right, still on the first line.
  const lang = ["Schwingungen und Wellen: vom Federpendel zur stehenden Welle", "Experimentalphysik für Fortgeschrittene, Wintersemester"];
  for (const breite of [1933, 1293, 1173, 1113, 1053, 683, 505])
    for (const [schritte, titel, cortex] of [[5, ...kurz], [40, ...kurz], [3, ...lang], [14, ...lang]] as [number, string, string][])
      it.each([["anchor", CSS], ["no anchor", OHNE_ANKER]])(`${breite} px, ${schritte} steps, ${titel.length} letters, %s: nothing on the menu, no row squeezed, inside the board`, async (_, css) => {
        await page.setViewportSize({ width: breite, height: 800 });
        await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${seite(schritte, titel, cortex)}</body></html>`);
        const befunde = await page.evaluate(() => {
          const out: string[] = [];
          const menue = document.querySelector(".plan-menue")!;
          const m = menue.getBoundingClientRect();
          if (m.left < 0 || m.right > innerWidth) out.push(`Menü ragt hinaus: ${m.left} bis ${m.right}`);
          for (const teil of document.querySelectorAll(".wb-kopf > *")) {
            const t = teil.getBoundingClientRect();
            const [l, r] = [Math.max(m.left, t.left), Math.min(m.right, t.right)];
            const [o, u] = [Math.max(m.top, t.top), Math.min(m.bottom, t.bottom)];
            if (l < r && o < u && !menue.contains(document.elementFromPoint((l + r) / 2, (o + u) / 2))) out.push(`${teil.className} liegt auf dem Menü`);
          }
          for (const z of menue.querySelectorAll("button")) if (z.scrollHeight > z.clientHeight + 1) out.push(`„${z.textContent}“ ist zusammengedrückt`);
          return out;
        });
        expect(befunde).toEqual([]);
      });
});
