// The solution sheet in real layout (0.8.21, test points 17 and 18): whether something is cut or
// covered needs a browser, which happy-dom is not. Runs in `npm test` where Playwright with Chromium
// can be required (as erklaer.browser.test.ts) and is skipped otherwise. With LB_BILDER=<folder> it
// also saves a picture of each width.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BlattInhalt, passeFormelnAn } from "./Loesungsblatt";
import { beispiel } from "./loesungsblatt.beispiel";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
// KaTeX's fonts from its own folder, so the formulas look as in the app.
const KATEX = require.resolve("katex/dist/katex.min.css");
const katexCss = readFileSync(KATEX, "utf8").replaceAll("url(fonts/", `url(${pathToFileURL(join(KATEX, "../fonts/")).href}`);
const CSS = [lies("../../design/tokens.css"), katexCss, lies("./loesungsblatt.css")].join("\n");
const ORDNER = mkdtempSync(join(tmpdir(), "loesungsblatt-"));

// Playwright brings its own types only where it is installed; tsc of the app must not need them.
type Page = any;
let chromium: any;
try {
  chromium = require("playwright").chromium;
} catch {
  chromium = undefined;
}

const HTML = renderToStaticMarkup(<BlattInhalt blatt={beispiel()} oeffne={() => {}} />);

// From a file, so the page may load the fonts from disk. Laid as on the board: in a plane moved and
// zoomed by a transform (BrettFlaeche), and fitted by the tile's own code once the fonts are there.
async function zeige(page: Page, breite: number, zoom = 1, html = HTML) {
  const datei = join(ORDNER, `blatt-${breite}.html`);
  writeFileSync(
    datei,
    `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body style="margin:0;background:var(--paper)">` +
      `<div class="ebene" style="position:relative;transform-origin:0 0;transform:translate(0,0) scale(${zoom})">` +
      `<div class="brett-el brett-loesungsblatt" style="position:absolute;left:0;top:0;width:${breite}px">${html}</div></div></body></html>`,
  );
  await page.goto(pathToFileURL(datei).href);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(`(${passeFormelnAn.toString()})(document.querySelector(".brett-loesungsblatt"))`);
}

// What sticks out of the sheet or lies on something else; empty when nothing is cut or covered.
const befunde = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const blatt = document.querySelector(".brett-loesungsblatt")!;
    const b = blatt.getBoundingClientRect();
    if (blatt.scrollWidth > blatt.clientWidth + 1) out.push(`Blatt ${blatt.scrollWidth} > ${blatt.clientWidth}`);
    // Every box outside a scrolling formula stays inside the sheet.
    for (const e of blatt.querySelectorAll<HTMLElement>("h2, h3, p, .lb-formel, .lb-scroll, .lb-punkt, .lb-nr, .lb-geaendert")) {
      const r = e.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) out.push(`${e.className || e.tagName} ragt hinaus`);
    }
    // Nothing lies on anything else: no two blocks overlap.
    const bloecke = [...blatt.querySelectorAll<HTMLElement>("h2, h3, .lb-satz, .lb-glied, .lb-formel:not(.lb-kette), .lb-notiz, .lb-hinweis, .lb-geaendert")];
    for (let i = 0; i < bloecke.length; i++) {
      for (let j = i + 1; j < bloecke.length; j++) {
        if (bloecke[i].contains(bloecke[j]) || bloecke[j].contains(bloecke[i])) continue;
        const a = bloecke[i].getBoundingClientRect();
        const n = bloecke[j].getBoundingClientRect();
        if (a.left < n.right - 1 && n.left < a.right - 1 && a.top < n.bottom - 1 && n.top < a.bottom - 1) out.push(`${bloecke[j].className || bloecke[j].tagName} liegt auf ${bloecke[i].className || bloecke[i].tagName}`);
      }
    }
    // The dot of the script is at the formula's top right, on no formula.
    for (const p of blatt.querySelectorAll<HTMLElement>(".lb-punkt")) {
      const r = p.getBoundingClientRect();
      for (const t of p.parentElement!.querySelectorAll<HTMLElement>(".lb-scroll")) {
        const s = t.getBoundingClientRect();
        if (r.left < s.right - 0.5 && r.top < s.bottom && r.bottom > s.top) out.push("Punkt liegt auf der Formel");
      }
    }
    return out;
  });

describe.skipIf(!chromium)("Lösungsblatt im Browser", () => {
  let browser: any;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 900, height: 1400 } });
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  for (const [name, breite] of [["breit", 640], ["schmal", 300]] as const) {
    it(`${name} (${breite} px): nothing cut or covered, one column`, async () => {
      await zeige(page, breite);
      expect(await befunde(page)).toEqual([]);
      if (process.env.LB_BILDER) await page.locator(".brett-loesungsblatt").screenshot({ path: `${process.env.LB_BILDER}/loesungsblatt-${name}.png` });
    });
  }

  it("wide: a chain and a note use the width, side by side; narrow: below each other", async () => {
    const lage = () =>
      page.evaluate(() => {
        const top = (sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top);
        const glieder = [...document.querySelectorAll(".lb-kette .lb-glied")].map((g) => { const r = g.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
        return { kette: glieder, formel: top(".lb-kette"), notiz: top(".lb-zeile[data-art=kette] .lb-notiz") };
      });
    await zeige(page, 640);
    const breit = await lage();
    expect(new Set(breit.kette).size).toBe(1);
    expect(Math.abs(breit.notiz - breit.formel)).toBeLessThan(30);
    await zeige(page, 300);
    const schmal = await lage();
    expect(schmal.kette[1]).toBeGreaterThan(schmal.kette[0]);
  });

  for (const zoom of [1, 0.6]) {
    it(`narrow (zoom ${zoom}): the long formula is shrunk and seen whole, its right edge inside the sheet`, async () => {
      await zeige(page, 300, zoom);
      const m = await page.evaluate(() => {
        const blatt = document.querySelector(".brett-loesungsblatt")!.getBoundingClientRect();
        const lang = document.querySelector<HTMLElement>(".lb-zeile[data-zeile$='P014'] .lb-scroll")!;
        const tex = lang.querySelector(".katex")!.getBoundingClientRect();
        return {
          rechts: tex.right,
          blattRechts: blatt.right,
          groesse: (lang.firstElementChild as HTMLElement).style.fontSize,
          ueber: [...document.querySelectorAll<HTMLElement>(".lb-scroll")].filter((s) => s.firstElementChild!.getBoundingClientRect().right > s.getBoundingClientRect().right + 0.5).map((s) => s.closest("[data-zeile]")!.getAttribute("data-zeile")),
        };
      });
      expect(m.groesse).toMatch(/^0\.\d+em$/);
      expect(m.ueber).toEqual([]);
      expect(m.rechts).toBeLessThanOrEqual(m.blattRechts);
      if (process.env.LB_BILDER && zoom === 1) await page.locator(".brett-loesungsblatt").screenshot({ path: `${process.env.LB_BILDER}/loesungsblatt-schmal.png` });
    });
  }

  it("UI4: the tutor's hint at a numbered formula ends before the number", async () => {
    const b = beispiel();
    const nummeriert = b.abschnitte.flatMap((a) => a.zeilen).find((z) => z.art === "formel" && z.nr)!;
    const mitHinweis = { ...b, hinweise: [...(b.hinweise ?? []), { id: "01M61H2D000000000000000H99", anker: { zeile: nummeriert.id }, text: "Das Vorzeichen gilt, wenn sich die Quelle auf dich zu bewegt." }] };
    await zeige(page, 640, 1, renderToStaticMarkup(<BlattInhalt blatt={mitHinweis} oeffne={() => {}} />));
    const ueber = await page.evaluate(() => {
      const nr = document.querySelector(".lb-nr")!.getBoundingClientRect();
      return [...document.querySelectorAll(".lb-hinweis")].filter((h) => [...h.getClientRects()].some((r) => r.left < nr.right - 1 && nr.left < r.right - 1 && r.top < nr.bottom - 1 && nr.top < r.bottom - 1)).length;
    });
    if (process.env.LB_BILDER) await page.locator(".brett-loesungsblatt").screenshot({ path: `${process.env.LB_BILDER}/loesungsblatt-hinweis.png` });
    expect(ueber).toBe(0);
  });

  it("very narrow: a formula shrinks to half its size at most, then its line scrolls", async () => {
    await zeige(page, 180);
    const m = await page.evaluate(() => {
      const lang = document.querySelector<HTMLElement>(".lb-zeile[data-zeile$='P014'] .lb-scroll")!;
      return {
        groesse: (lang.firstElementChild as HTMLElement).style.fontSize,
        klasse: lang.classList.contains("lb-zu-breit"),
        scrollt: lang.scrollWidth > lang.clientWidth,
        overflow: getComputedStyle(lang).overflowX,
        andere: [...document.querySelectorAll(".lb-zu-breit")].length,
      };
    });
    expect(m).toEqual({ groesse: "0.5em", klasse: true, scrollt: true, overflow: "auto", andere: 1 });
  });

  it("wide: a formula that fits keeps its size", async () => {
    await zeige(page, 640);
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".lb-scroll > *")].filter((e) => e.style.fontSize).length)).toBe(0);
  });

  it("final value double red, intermediate single red, headings green, sentences blue (test point 18)", async () => {
    await zeige(page, 640);
    const stil = await page.evaluate(() => {
      const s = (sel: string) => getComputedStyle(document.querySelector(sel)!);
      const farbe = (v: string) => {
        const d = document.createElement("div");
        d.style.color = `var(${v})`;
        document.body.append(d);
        const c = getComputedStyle(d).color;
        d.remove();
        return c;
      };
      return {
        schluss: [s(".lb-schluss").borderBottomStyle, s(".lb-schluss").borderBottomColor],
        zwischen: [s(".lb-zwischen").borderBottomStyle, s(".lb-zwischen").borderBottomColor],
        ueberschrift: s(".lb-ueberschrift").color,
        satz: s(".lb-satz").color,
        formel: s(".lb-formel").color,
        rot: farbe("--bad"),
        gruen: farbe("--accent"),
        blau: farbe("--x1"),
        schwarz: farbe("--ink"),
      };
    });
    expect(stil.schluss).toEqual(["double", stil.rot]);
    expect(stil.zwischen).toEqual(["solid", stil.rot]);
    expect(stil.ueberschrift).toBe(stil.gruen);
    expect(stil.satz).toBe(stil.blau);
    expect(stil.formel).toBe(stil.schwarz);
  });
});

// The PDF pages (A1b) as the app makes them: its own code, built by Vite (fonts inlined as in the
// app), drawing the sheet into A4 pictures in Chromium. With LB_BILDER also page 1 as a picture.
describe.skipIf(!chromium)("Lösungsblatt als PDF-Seiten im Browser (A1b)", () => {
  let browser: any;
  let page: Page;
  beforeAll(async () => {
    const aus = join(ORDNER, "pdf-probe");
    const hier = (d: string) => new URL(d, import.meta.url).pathname;
    const eingang = join(ORDNER, "probe.ts");
    writeFileSync(
      eingang,
      `import ${JSON.stringify(hier("../../design/tokens.css"))}; import ${JSON.stringify(KATEX)};
       import { seitenAlsJpeg } from ${JSON.stringify(hier("./loesungsblatt-pdf.tsx"))};
       import { beispiel } from ${JSON.stringify(hier("./loesungsblatt.beispiel.ts"))};
       (window as any).seiten = () => seitenAlsJpeg(beispiel());`,
    );
    await build({
      configFile: false,
      logLevel: "error",
      root: hier("../.."),
      publicDir: false,
      mode: "production",
      // Vitest runs with NODE_ENV=test, which would set the JSX for development.
      esbuild: { jsx: "automatic", jsxDev: false },
      // A library build leaves these to its user; here the page is the user.
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
      build: { outDir: aus, write: true, emptyOutDir: true, lib: { entry: eingang, formats: ["iife"], name: "probe", fileName: () => "probe.js" }, cssCodeSplit: false },
    });
    const css = readdirSync(aus).filter((d) => d.endsWith(".css")).map((d) => readFileSync(join(aus, d), "utf8")).join("\n").replaceAll("url(/", `url(${pathToFileURL(aus).href}/`);
    writeFileSync(join(aus, "probe.html"), `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><script src="probe.js"></script></body></html>`);
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.goto(pathToFileURL(join(aus, "probe.html")).href);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  });

  it("A4 pages as JPEG, each cut between two lines, the formulas set in KaTeX's fonts", async () => {
    const m = await page.evaluate(async () => {
      const seiten: string[] = await (window as any).seiten();
      const masse = await Promise.all(
        seiten.map(
          (s) =>
            new Promise<number[]>((fertig) => {
              const b = new Image();
              b.onload = () => fertig([b.naturalWidth, b.naturalHeight]);
              b.src = `data:image/jpeg;base64,${s}`;
            }),
        ),
      );
      return { seiten, masse, katex: document.fonts.check("16px KaTeX_Main"), rest: document.querySelectorAll(".lb-druck").length };
    });
    expect(m.seiten.length).toBeGreaterThanOrEqual(1);
    for (const [b, h] of m.masse) expect([b, h]).toEqual([1588, 2246]);
    expect(m.katex).toBe(true);
    // The page it laid out is gone again.
    expect(m.rest).toBe(0);
    if (process.env.LB_BILDER) {
      for (const [i, s] of m.seiten.entries()) writeFileSync(`${process.env.LB_BILDER}/loesungsblatt-pdf-seite${i + 1}.jpg`, Buffer.from(s, "base64"));
    }
  }, 60_000);

  it("renders dark, high-contrast PDF pages with light tokens in dark mode (#2957)", async () => {
    const res = await page.evaluate(async () => {
      document.documentElement.dataset.theme = "dunkel";
      try {
        const probe = document.createElement("div");
        probe.className = "brett-el brett-loesungsblatt lb-druck";
        probe.dataset.theme = "hell";
        document.body.append(probe);
        const cs = getComputedStyle(probe);
        const tokens = {
          ink: cs.getPropertyValue("--ink").trim(),
          muted: cs.getPropertyValue("--muted").trim(),
          sheet: cs.getPropertyValue("--sheet").trim(),
          accent: cs.getPropertyValue("--accent").trim(),
          bad: cs.getPropertyValue("--bad").trim(),
          rule: cs.getPropertyValue("--rule").trim(),
          x1: cs.getPropertyValue("--x1").trim(),
          x3: cs.getPropertyValue("--x3").trim(),
        };
        probe.remove();

        const seiten: string[] = await (window as any).seiten();
        const img = await new Promise<HTMLImageElement>((fertig) => {
          const b = new Image();
          b.onload = () => fertig(b);
          b.src = `data:image/jpeg;base64,${seiten[0]}`;
        });
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let minLum = 255;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (lum < minLum) minLum = lum;
        }
        return { tokens, minLum };
      } finally {
        delete document.documentElement.dataset.theme;
      }
    });
    expect(res.tokens).toEqual({
      ink: "#1a1d23",
      muted: "#5c636e",
      sheet: "#fbfcfc",
      accent: "#4a5d4e",
      bad: "#a3402f",
      rule: "#cdd1d5",
      x1: "#3d5a80",
      x3: "#855715",
    });
    expect(res.minLum).toBeLessThan(80);
  }, 60_000);

  it("keeps custom accent and light ground in light mode (#1037)", async () => {
    const res = await page.evaluate(async () => {
      document.documentElement.dataset.theme = "hell";
      document.documentElement.dataset.grundHell = "warm";
      document.documentElement.style.setProperty("--accent", "#2f5d8a");
      let gesehen: { theme: string | undefined; accent: string; sheet: string } | null = null;
      const obs = new MutationObserver(() => {
        const el = document.querySelector<HTMLElement>(".lb-druck");
        if (!el || gesehen) return;
        const cs = getComputedStyle(el);
        gesehen = {
          theme: el.dataset.theme,
          accent: cs.getPropertyValue("--accent").trim(),
          sheet: cs.getPropertyValue("--sheet").trim(),
        };
      });
      obs.observe(document.body, { childList: true, subtree: true });
      try {
        await (window as any).seiten();
        return gesehen;
      } finally {
        obs.disconnect();
        delete document.documentElement.dataset.theme;
        delete document.documentElement.dataset.grundHell;
        document.documentElement.style.removeProperty("--accent");
      }
    });
    expect(res).toEqual({
      theme: undefined,
      accent: "#2f5d8a",
      sheet: "#fcfaf5",
    });
  }, 60_000);
});
