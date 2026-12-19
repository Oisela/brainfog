// @vitest-environment happy-dom
// The two windows of „Vorlesung aufnehmen“ in real layout (VL5): narrow and wide, light and dark.
// happy-dom draws the markup (the windows are portals), Chromium lays it out with the app's own
// rules. Runs where Playwright with Chromium can be required and is skipped otherwise. With
// LB_BILDER=<folder> it also saves a picture of each.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schreib } from "../einstellungen/speicher";
import { vorlesungAufnahme, type VorlesungZustand } from "./aufnahme";
import { AufnahmeFenster, EINVERSTAENDNIS_KEY, VorlesungAufnehmen } from "./VorlesungAufnehmen";

vi.mock("../sprache/MikrofonPegel", () => ({
  MikrofonPegel: () => (
    <span className="pegel pegel-klein">
      <span className="pegel-fuellung" style={{ width: "40%" }} />
    </span>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);
const lies = (pfad: string) => readFileSync(join(__dirname, pfad), "utf8");
const CSS = ["../design/tokens.css", "../design/base.css", "../sprache/sprache.css", "./vorlesung.css"].map(lies).join("\n");
const ORDNER = mkdtempSync(join(tmpdir(), "vorlesung-"));

type Page = any;
let chromium: any;
try {
  chromium = require("playwright").chromium;
} catch {
  chromium = undefined;
}

const leer: VorlesungZustand = { stand: null, angefangene: [], meldung: null, marker: [], fenster: false };

// The markup of a window as React draws it into the body.
async function markup(was: "hinweis" | "start" | "aufnahme"): Promise<string> {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  schreib(EINVERSTAENDNIS_KEY, was === "hinweis" ? "nein" : "ja");
  vi.spyOn(vorlesungAufnahme, "vorschlag").mockResolvedValue("VO 14 · 06.12.");
  vi.spyOn(vorlesungAufnahme, "pcTonStand").mockResolvedValue({ verfuegbar: true, grund: null });
  if (was === "aufnahme") {
    vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({
      ...leer,
      fenster: true,
      stand: { id: "A", titel: "VO 14 · 06.12.", sekunden: 2832, audio_ms: 2832000, pausiert: false, abgebrochen: false },
      marker: [
        { id: "M1", was: "merken", sekunde: 760, text: "" },
        { id: "M2", was: "nicht_verstanden", sekunde: 1865, text: "" },
        { id: "M3", was: "idee", sekunde: 2690, text: "Maxwell-Relation mit der freien Energie vergleichen" },
      ],
    });
    await act(async () => root.render(<AufnahmeFenster />));
  } else {
    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="Theoretische Physik 4" />));
    await act(async () => document.body.querySelector<HTMLElement>('[data-testid="vorlesung-aufnehmen"]')!.click());
  }
  const html = document.body.querySelector(".dialog-schleier")!.outerHTML;
  await act(async () => root.unmount());
  el.remove();
  vi.restoreAllMocks();
  return html;
}

async function zeige(page: Page, html: string, breite: number, thema: "hell" | "dunkel") {
  await page.setViewportSize({ width: breite, height: 760 });
  const datei = join(ORDNER, `fenster-${breite}-${thema}.html`);
  writeFileSync(datei, `<!doctype html><html data-theme="${thema}"><head><meta charset="utf-8"><style>${CSS}</style></head><body style="margin:0;background:var(--paper)">${html}</body></html>`);
  await page.goto(pathToFileURL(datei).href);
}

// What sticks out of the window or lies on something else; empty when all is well.
const befunde = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const fenster = document.querySelector(".dialog")!;
    const f = fenster.getBoundingClientRect();
    if (f.left < 0 || f.right > window.innerWidth) out.push("Fenster ragt aus dem Bild");
    if (fenster.scrollWidth > fenster.clientWidth + 1) out.push(`Fenster läuft quer über: ${fenster.scrollWidth} > ${fenster.clientWidth}`);
    const name = (e: Element) => e.textContent?.trim() || e.getAttribute("aria-label") || e.className;
    const teile = [...fenster.querySelectorAll("button, input, select, li, h2, .vl-uhr")];
    for (const e of teile) {
      const r = e.getBoundingClientRect();
      if (r.left < f.left - 0.5 || r.right > f.right + 0.5) out.push(`„${name(e)}“ ragt hinaus`);
      if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 1) out.push(`„${name(e)}“ ist abgeschnitten`);
    }
    const tasten = [...fenster.querySelectorAll("button, input, select")];
    for (let i = 0; i < tasten.length; i++)
      for (let j = i + 1; j < tasten.length; j++) {
        const a = tasten[i].getBoundingClientRect();
        const b = tasten[j].getBoundingClientRect();
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`„${name(tasten[j])}“ liegt auf „${name(tasten[i])}“`);
      }
    // The four buttons are large: a tap without looking hits.
    for (const k of fenster.querySelectorAll(".vl-marker-knopf")) {
      const r = k.getBoundingClientRect();
      if (r.height < 60 || r.width < 120) out.push(`„${name(k)}“ ist klein: ${Math.round(r.width)} × ${Math.round(r.height)}`);
    }
    return out;
  });

describe.skipIf(!chromium)("Vorlesung aufnehmen im Browser (VL5)", () => {
  let browser: any;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  for (const was of ["hinweis", "start", "aufnahme"] as const) {
    for (const breite of [360, 1280]) {
      for (const thema of ["hell", "dunkel"] as const) {
        it(`${was}, ${breite} px, ${thema}: nothing sticks out, nothing lies on another`, async () => {
          await zeige(page, await markup(was), breite, thema);
          if (process.env.LB_BILDER) await page.screenshot({ path: `${process.env.LB_BILDER}/vorlesung-${was}-${breite}-${thema}.png` });
          expect(await befunde(page)).toEqual([]);
        });
      }
    }
  }
});
