// The tutor's bar and the PDF's bar in an exercise, in real layout (UI4): whether keys lie on each
// other, Hans covers a button or the PDF's bar runs out needs a browser, which happy-dom is not.
// The markup is laid by hand with the classes of HansLeiste, uebung.platz and PdfFenster; the rules
// are the app's own files. Runs where Playwright with Chromium can be required and is skipped
// otherwise. With LB_BILDER=<folder> it also saves a picture of each width.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const CSS = ["../design/tokens.css", "../design/base.css", "../layout/layout.css", "../ansichten/probepruefung.css", "./frei/hans-leiste.css", "./tutor-seite.css"].map(lies).join("\n");
const HANS = pathToFileURL(fileURLToPath(new URL("../design/hans/schlaeft.webp", import.meta.url))).href;
const ORDNER = mkdtempSync(join(tmpdir(), "uebung-leisten-"));

type Page = any;
let chromium: any;
try {
  chromium = require("playwright").chromium;
} catch {
  chromium = undefined;
}

const symbol = `<svg class="symbol" width="18" height="18" aria-hidden="true"></svg>`;
const schalter = (name: string) => `<button type="button" aria-label="${name}" aria-pressed="false">${symbol}</button>`;
const SEITE =
  `<div class="shell" style="position:fixed;inset:0"><main style="position:relative;flex:1"><div class="tutor-whiteboard pdf-offen pdf-rechts">` +
  `<aside class="wb-pdf"><section class="pdf-fenster"><div class="pdf-leiste">` +
  `<button aria-label="Vorherige Seite">‹</button><input inputmode="numeric" value="1" aria-label="Seite"><span class="gedaempft">/ 1</span><button aria-label="Nächste Seite">›</button>` +
  ["Inhaltsverzeichnis", "Auswählen", "Textmarker", "Stift", "Ausschnitt", "Notiz"].map(schalter).join("") +
  `<span class="pdf-zoom"><button aria-label="Kleiner">−</button><span>100 %</span><button aria-label="Größer">+</button></span>` +
  ["Suchen", "Seite wechseln", "Schließen"].map(schalter).join("") +
  `</div></section></aside></div></main>` +
  `<div class="hans-unten"><section class="hans-leiste" aria-label="Tutor"><div class="hans-rechts">` +
  `<div class="hans-ecke"><img class="hans-pose" src="${HANS}" alt=""></div>` +
  `<div class="hans-status"><span class="hans-status-text">Erklär mir die Teilaufgabe a von deinem Blatt.</span></div>` +
  `<div class="hans-knoepfe"><button type="button" class="primaer">Ich erkläre den Schritt selbst</button><button type="button" class="hans-knopf-leise">Überspringen</button></div>` +
  `<form class="hans-eingabe"><div class="hans-feld"><textarea rows="1" placeholder="Sag es oder schreib hier …"></textarea>` +
  `<button type="button" class="hans-knopf-leise uebung-zeitdruck">Zeitdruck</button><button type="button" class="hans-knopf-leise uebung-von-vorn">Von vorn</button>` +
  `<button type="button" class="tutor-symbol" aria-label="Diktieren">${symbol}</button><button type="button" class="tutor-symbol hans-zahnrad-knopf" aria-label="Einstellungen">${symbol}</button>` +
  `</div><button type="submit" class="hans-senden primaer">Senden</button></form>` +
  `</div></section></div></div>`;

async function zeige(page: Page, breite: number) {
  await page.setViewportSize({ width: breite, height: 600 });
  const datei = join(ORDNER, `leisten-${breite}.html`);
  writeFileSync(datei, `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body style="margin:0;background:var(--paper)">${SEITE}</body></html>`);
  await page.goto(pathToFileURL(datei).href);
  await page.evaluate(() => Promise.all([...document.images].map((b) => b.decode().catch(() => {}))));
  // As HansLeiste does: the bar's measured height, which Hans takes as his own.
  await page.evaluate(() => document.documentElement.style.setProperty("--leiste-unten", `${document.querySelector(".hans-leiste")!.getBoundingClientRect().height}px`));
}

// What lies on something else or runs out of its bar; empty when all is well.
const befunde = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const kiste = (e: Element) => e.getBoundingClientRect();
    const name = (e: Element) => e.textContent?.trim() || e.getAttribute("aria-label") || e.className;
    const trifft = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const tasten = [...document.querySelectorAll(".hans-leiste button, .hans-feld > textarea")];
    for (let i = 0; i < tasten.length; i++) {
      // A key shows its whole word.
      if (tasten[i].scrollWidth > tasten[i].clientWidth + 1 && tasten[i].tagName === "BUTTON") out.push(`„${name(tasten[i])}“ ist abgeschnitten`);
      for (let j = i + 1; j < tasten.length; j++) if (trifft(kiste(tasten[i]), kiste(tasten[j]))) out.push(`„${name(tasten[j])}“ liegt auf „${name(tasten[i])}“`);
    }
    const hans = kiste(document.querySelector(".hans-pose")!);
    for (const t of tasten) if (trifft(hans, kiste(t))) out.push(`Hans verdeckt „${name(t)}“`);
    const feld = kiste(document.querySelector(".hans-feld > textarea")!);
    // Beside the PDF the bar keeps most of the room: the app's field holds more keys than this one.
    const leiste = kiste(document.querySelector(".hans-leiste")!);
    const platz = kiste(document.querySelector(".tutor-whiteboard")!).width - kiste(document.querySelector(".wb-pdf")!).width - hans.right;
    if (leiste.width < Math.min(900, platz) - 60) out.push(`Leiste nur ${Math.round(leiste.width)} px von ${Math.round(platz)}`);
    if (feld.width < 80) out.push(`Feld nur ${Math.round(feld.width)} px breit`);
    const pdf = kiste(document.querySelector(".pdf-leiste")!);
    for (const e of document.querySelectorAll(".pdf-leiste > *")) {
      const r = kiste(e);
      if (r.left < pdf.left - 0.5 || r.right > pdf.right + 0.5) out.push(`PDF-Leiste: „${name(e)}“ ragt hinaus`);
    }
    const zahl = document.querySelector(".pdf-leiste > .gedaempft")!;
    if (zahl.getClientRects().length > 1) out.push("PDF-Leiste: Seitenzahl bricht um");
    return out;
  });

describe.skipIf(!chromium)("Leisten der Übung im Browser (UI4)", () => {
  let browser: any;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  for (const breite of [1440, 1100, 1024, 800]) {
    it(`${breite} px beside the PDF: no key on another, Hans covers none, the PDF's bar stays inside`, async () => {
      await zeige(page, breite);
      if (process.env.LB_BILDER) await page.screenshot({ path: `${process.env.LB_BILDER}/leisten-${breite}.png` });
      expect(await befunde(page)).toEqual([]);
    });
  }
});
