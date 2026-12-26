// Where the cover-mode controls really lie needs a browser with layout, which happy-dom is not. Runs in
// `npm test` where Playwright with Chromium can be required (as Tabelle.browser.test.tsx), skipped otherwise.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { huelle, KACHEL_RAND, KACHEL_ZOOM_MAX, passeKachel, rahme, type Kamera, type Kiste } from "../geometrie";
import { AbdeckEbene, AbdeckLeiste } from "./AbdeckModus";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const schriften = new URL("../../design/schriften/", import.meta.url).href;
const CSS = [
  lies("../../design/schriften/schriften.css").replaceAll("url(./", `url(${schriften}`),
  ...["../../design/tokens.css", "../../design/base.css", "../brett.css", "../ebene.css", "./abdecken.css"].map(lies),
].join("\n");
const ORDNER = mkdtempSync(join(tmpdir(), "abdecken-"));

let chromium: any;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

/** First line of a tile (its caption) in world pixels. */
const BESCHRIFTUNG = 28;
/** Space below the last line of a tile in world pixels (padding and line box). */
const LUFT_UNTEN = 13;
// Narrow tiles in every corner, rows 40 px apart as the core lays them (platz.rs, ABSTAND).
const KISTEN = new Map<string, Kiste>([
  ["oben-links", { x: 20, y: 20, b: 134, h: 72 }],
  ["oben-mitte", { x: 290, y: 20, b: 280, h: 72 }],
  ["oben-rechts", { x: 706, y: 20, b: 134, h: 72 }],
  ["unten-links", { x: 20, y: 132, b: 280, h: 160 }],
  ["unten-rechts", { x: 706, y: 132, b: 134, h: 160 }],
]);
const elemente = (kisten: Map<string, Kiste>) => [...kisten.keys()].map((id): BrettLiegend => ({ art: "formel", id, wer: "tutor", x: 0, y: 0, formel: "" }));

describe.skipIf(!chromium)("Lage der Abdeck-Knöpfe im Browser", () => {
  let browser: any;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
    rmSync(ORDNER, { recursive: true, force: true });
  });

  type Knopf = Kiste & { kachel: string; text: string; trefferFuer?: string };
  async function miss(b: number, h: number, kam: Kamera, kisten = KISTEN, anzahl = 5, bewertet = 0): Promise<{ knoepfe: Knopf[]; leiste: Kiste; zeilen: number }> {
    const nichts = () => {};
    const html = renderToStaticMarkup(
      <div className="brett" style={{ position: "fixed", inset: 0, border: 0 }}>
        <div className="brett-welt" style={{ transform: `translate(${kam.x}px, ${kam.y}px) scale(${kam.k})` }}>
          <div className="brett-ebene">
            <AbdeckEbene
              elemente={elemente(kisten)}
              kisten={kisten}
              aufgedeckt={new Set(kisten.keys())}
              onUmschalten={nichts}
              onBewerten={nichts}
            />
          </div>
        </div>
        <AbdeckLeiste aufgedeckt={anzahl} gesamt={anzahl} gewusst={bewertet} nochmal={bewertet} onAlleAbdecken={nichts} onAlleAufdecken={nichts} onBeenden={nichts} />
      </div>,
    );
    const datei = join(ORDNER, "lage.html");
    writeFileSync(datei, `<!doctype html><meta charset="utf-8"><style>${CSS}</style><body>${html}</body>`);
    const page = await browser.newPage({ viewport: { width: b, height: h } });
    try {
      await page.goto(pathToFileURL(datei).href);
      return await page.evaluate(async () => {
        await document.fonts.ready;
        const box = (e: Element): Kiste => {
          const r = e.getBoundingClientRect();
          return { x: r.x, y: r.y, b: r.width, h: r.height };
        };
        const leiste = document.querySelector(".brett-abdeck-leiste")!;
        return {
          knoepfe: [...document.querySelectorAll<HTMLElement>(".brett-abdeckung-gruppe button")].map((k) => ({
            kachel: (k.dataset.bewertenFuer ?? k.dataset.abdeckungFuer)!,
            text: k.innerText.replace(/\s+/g, " ").trim(),
            // The tile a click on the middle of the button really reaches.
            trefferFuer: ((r) => {
              const ziel = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button");
              return ziel === k ? (k.dataset.bewertenFuer ?? k.dataset.abdeckungFuer) : ziel?.outerHTML.slice(0, 80);
            })(k.getBoundingClientRect()),
            ...box(k),
          })),
          leiste: box(leiste),
          zeilen: new Set([...leiste.querySelectorAll("button")].map((k) => Math.round(k.getBoundingClientRect().y))).size,
        };
      });
    } finally {
      await page.close();
    }
  }

  const schirm = (k: Kiste, kam: Kamera): Kiste => ({ x: k.x * kam.k + kam.x, y: k.y * kam.k + kam.y, b: k.b * kam.k, h: k.h * kam.k });
  // 0.1 px: rounding of the scaled layout.
  const drin = (k: Kiste, b: number, h: number) => k.x >= -0.1 && k.y >= -0.1 && k.x + k.b <= b + 0.1 && k.y + k.h <= h + 0.1;
  const trifft = (p: Kiste, q: Kiste) => p.x < q.x + q.b && q.x < p.x + p.b && p.y < q.y + q.h && q.y < p.y + p.h;

  it("writes the words out on wide tiles and shows only symbols on narrow ones", async () => {
    const { knoepfe } = await miss(1280, 720, { x: 0, y: 0, k: 1 });
    const texte = (id: string) => knoepfe.filter((k) => k.kachel === id).map((k) => k.text);
    expect(texte("oben-mitte")).toEqual(["✓ Gewusst", "↺ Nochmal", "Abdecken"]);
    expect(texte("oben-links")).toEqual(["✓", "↺", ""]);
  });

  it("keeps the bar in one row on a board of 698 px (1280×720 with both side columns)", async () => {
    const { leiste, zeilen } = await miss(698, 595, { x: 0, y: 0, k: 1 }, KISTEN, 88, 88);
    expect(zeilen).toBe(1);
    expect(leiste.h).toBeLessThan(42);
    // 674 px fit; the app showed the bar 40 px wider than this page (641 to 601 px).
    expect(leiste.b).toBeLessThan(620);
    expect(drin(leiste, 698, 595)).toBe(true);
  });

  for (const [b, h] of [[800, 720], [1280, 720], [1280, 800], [1920, 1080]]) {
    it(`keeps every control in view and off all captions with the whole board shown (${b}×${h})`, async () => {
      const kam = rahme(huelle(KISTEN.values())!, b, h);
      const { knoepfe } = await miss(b, h, kam);
      expect(knoepfe).toHaveLength(15);
      expect(knoepfe.filter((k) => !drin(k, b, h))).toEqual([]);
      const koepfe = [...KISTEN.values()].map((k) => schirm({ ...k, h: BESCHRIFTUNG }, kam));
      expect(knoepfe.filter((k) => koepfe.some((kopf) => trifft(k, kopf)))).toEqual([]);
      const texte = new Map([...KISTEN].map(([id, k]) => [id, schirm({ ...k, h: k.h - LUFT_UNTEN - 0.1 }, kam)]));
      expect(knoepfe.filter((k) => trifft(k, texte.get(k.kachel)!))).toEqual([]);
    });

    it(`keeps a tile's own controls in view when the board zooms to it (${b}×${h})`, async () => {
      for (const [id, kiste] of KISTEN) {
        const { knoepfe } = await miss(b, h, passeKachel(kiste, b, h));
        expect(knoepfe.filter((k) => k.kachel === id && !drin(k, b, h))).toEqual([]);
      }
      // The tightest case: a tile that fills the height at the largest zoom.
      const hoch = { x: 20, y: 20, b: 280, h: (h - 2 * KACHEL_RAND) / KACHEL_ZOOM_MAX };
      const { knoepfe } = await miss(b, h, passeKachel(hoch, b, h), new Map([["hoch", hoch]]));
      expect(knoepfe).toHaveLength(3);
      expect(knoepfe.filter((k) => !drin(k, b, h))).toEqual([]);
    });

    // Short formulas in one row, 32 px apart (ABSTAND_MIN); 44 px is about a single letter.
    for (const [breite, anzahl] of [[134, 2], [134, 3], [200, 2], [44, 3]]) {
      it(`keeps the controls of ${anzahl} tiles of ${breite} px side by side apart (${b}×${h})`, async () => {
        const reihe = new Map(
          Array.from({ length: anzahl }, (_, i): [string, Kiste] => [`k${i}`, { x: 20 + i * (breite + 32), y: 20, b: breite, h: 72 }]),
        );
        for (const maxK of [0.4, 1, 1.6]) {
          const kam = rahme(huelle(reihe.values())!, b, h, 32, maxK);
          const { knoepfe } = await miss(b, h, kam, reihe);
          expect(knoepfe).toHaveLength(3 * anzahl);
          expect(knoepfe.filter((k) => !drin(k, b, h))).toEqual([]);
          expect(knoepfe.filter((k) => k.trefferFuer !== k.kachel)).toEqual([]);
          expect(knoepfe.filter((k, i) => knoepfe.some((q, j) => i !== j && trifft(k, q)))).toEqual([]);
          expect(knoepfe.filter((k) => [...reihe].some(([id, q]) => id !== k.kachel && trifft(k, schirm(q, kam))))).toEqual([]);
          // D18: at 100 % every control is at least 24 × 24 px.
          if (kam.k === 1) expect(knoepfe.filter((k) => k.b < 23.9 || k.h < 23.9)).toEqual([]);
        }
      });
    }

    it(`keeps the controls of the only coverable tile in view at either edge of the board (${b}×${h})`, async () => {
      for (const x of [20, 706]) {
        const kam = rahme({ x: 20, y: 20, b: 820, h: 272 }, b, h);
        const { knoepfe } = await miss(b, h, kam, new Map([["einzig", { x, y: 20, b: 134, h: 72 }]]));
        expect(knoepfe).toHaveLength(3);
        expect(knoepfe.filter((k) => !drin(k, b, h))).toEqual([]);
      }
    });

    it(`shows the whole bar, in one row from 1280 px on (${b}×${h})`, async () => {
      const { leiste, zeilen } = await miss(b, h, { x: 0, y: 0, k: 1 });
      expect(drin(leiste, b, h)).toBe(true);
      if (b >= 1280) expect(zeilen).toBe(1);
    });
  }
});
