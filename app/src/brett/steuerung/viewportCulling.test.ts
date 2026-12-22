import { describe, expect, it } from "vitest";
import {
  STANDARD_OVERSCAN_PX,
  ermittleSichtbareKacheln,
  weltSichtfeld,
  type KachelGeometrie,
} from "./viewportCulling";

function kachel(id: string, x: number, y: number, breite = 200, hoehe = 150): KachelGeometrie {
  return { id, x, y, breite, hoehe };
}

describe("viewportCulling", () => {
  const standardViewport = { breite: 1000, hoehe: 800 };

  it("returns empty array for an empty board", () => {
    const ergebnis = ermittleSichtbareKacheln([], {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
    });
    expect(ergebnis).toEqual([]);
  });

  it("computes world viewport bounds matching translate(x, y) scale(zoom) with default 250px overscan", () => {
    expect(STANDARD_OVERSCAN_PX).toBe(250);

    const feld = weltSichtfeld({ x: -100, y: 50, zoom: 1 }, standardViewport);
    expect(feld).toEqual({
      links: -150,
      rechts: 1350,
      oben: -300,
      unten: 1000,
    });
  });

  it("filters tiles on pan and preserves deterministic input order", () => {
    const kacheln = [
      kachel("links-draussen", -600, 100, 100, 100),
      kachel("sichtbar-1", 600, 100, 200, 150),
      kachel("sichtbar-2", 1200, 300, 200, 150),
      kachel("rechts-draussen", 2200, 100, 200, 150),
    ];

    // Camera shifted by x = -500 means screen [0..1000] maps to world [500..1500].
    const sichtbar = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: -500, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: 0,
    });

    expect(sichtbar.map((k) => k.id)).toEqual(["sichtbar-1", "sichtbar-2"]);
  });

  it("handles zooming in and zooming out accurately in world coordinates", () => {
    const kacheln = [
      kachel("nah", 100, 100, 100, 100),
      kachel("mittel", 700, 100, 100, 100),
      kachel("fern", 1800, 100, 100, 100),
    ];

    // Zoomed in 2x: screen [0..1000] maps to world [0..500].
    const reingezoomt = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 2 },
      viewport: standardViewport,
      overscanPx: 0,
    });
    expect(reingezoomt.map((k) => k.id)).toEqual(["nah"]);

    // Zoomed out 0.5x: screen [0..1000] maps to world [0..2000].
    const rausgezoomt = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 0.5 },
      viewport: standardViewport,
      overscanPx: 0,
    });
    expect(rausgezoomt.map((k) => k.id)).toEqual(["nah", "mittel", "fern"]);
  });

  it("applies default 250px overscan, custom overscan, boundary touch, and clamps negative overscan to 0", () => {
    const kacheln = [
      kachel("am-rand-0", 1000, 0, 100, 100),
      kachel("im-standard-overscan", 1250, 0, 100, 100),
      kachel("hinter-standard-overscan", 1251, 0, 100, 100),
      kachel("im-grossen-overscan", 1450, 0, 100, 100),
    ];

    const standard = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
    });
    expect(standard.map((k) => k.id)).toEqual(["am-rand-0", "im-standard-overscan"]);

    const benutzerdefiniert = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: 500,
    });
    expect(benutzerdefiniert.map((k) => k.id)).toEqual([
      "am-rand-0",
      "im-standard-overscan",
      "hinter-standard-overscan",
      "im-grossen-overscan",
    ]);

    const negativ = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: -200,
    });
    expect(negativ.map((k) => k.id)).toEqual(["am-rand-0"]);
  });

  it("always keeps focused and explicitly pinned tiles visible even when offscreen", () => {
    const kacheln = [
      kachel("fokus-fern", -5000, -5000, 200, 150),
      kachel("unsichtbar", 5000, 5000, 200, 150),
      kachel("sichtbar", 200, 200, 200, 150),
      kachel("auswahl-fern", 9000, 0, 200, 150),
    ];

    const sichtbar = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: 0,
      fokusId: "fokus-fern",
      immerSichtbarIds: ["auswahl-fern"],
    });

    expect(sichtbar.map((k) => k.id)).toEqual(["fokus-fern", "sichtbar", "auswahl-fern"]);
  });

  it("keeps an oversized tile that encloses the entire viewport visible", () => {
    const kacheln = [
      kachel("riesig", -4000, -4000, 12000, 12000),
      kachel("draussen", 15000, 15000, 100, 100),
    ];

    const sichtbar = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: 0,
    });

    expect(sichtbar.map((k) => k.id)).toEqual(["riesig"]);
  });

  it("fails open and keeps all tiles visible on invalid camera or viewport values", () => {
    const kacheln = [kachel("a", 0, 0), kachel("b", 9000, 9000)];

    const ungueltigeFaelle = [
      { kamera: { x: 0, y: 0, zoom: 0 }, viewport: standardViewport },
      { kamera: { x: 0, y: 0, zoom: -1 }, viewport: standardViewport },
      { kamera: { x: Number.NaN, y: 0, zoom: 1 }, viewport: standardViewport },
      { kamera: { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 }, viewport: standardViewport },
      { kamera: { x: 0, y: 0, zoom: Number.NaN }, viewport: standardViewport },
      { kamera: { x: 0, y: 0, zoom: 1 }, viewport: { breite: -100, hoehe: 800 } },
      { kamera: { x: 0, y: 0, zoom: 1 }, viewport: { breite: 1000, hoehe: 0 } },
      { kamera: { x: 0, y: 0, zoom: 1 }, viewport: { breite: Number.NaN, hoehe: 800 } },
      { kamera: { x: 0, y: 0, zoom: 1 }, viewport: { breite: 1000, hoehe: Number.POSITIVE_INFINITY } },
    ];

    for (const optionen of ungueltigeFaelle) {
      expect(weltSichtfeld(optionen.kamera, optionen.viewport)).toBeNull();
      expect(ermittleSichtbareKacheln(kacheln, optionen).map((k) => k.id)).toEqual(["a", "b"]);
    }
  });

  it("handles non-finite overscan and invalid tile geometry safely without throwing", () => {
    const kacheln = [
      kachel("nan-x", Number.NaN, 0, 100, 100),
      kachel("inf-b", 5000, 5000, Number.POSITIVE_INFINITY, 100),
      kachel("neg-h", 5000, 5000, 100, -50),
      kachel("draussen", 5000, 5000, 100, 100),
      kachel("drin", 100, 100, 100, 100),
    ];

    // Invalid tile geometry fails open so broken measurements never silently disappear.
    const beiUngueltigerKachel = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: 0,
    });
    expect(beiUngueltigerKachel.map((k) => k.id)).toEqual(["nan-x", "inf-b", "neg-h", "drin"]);

    // NaN overscan falls back to default overscan; +Infinity overscan keeps all tiles visible.
    const beiNanOverscan = ermittleSichtbareKacheln([kachel("rand", 1200, 0), kachel("weit", 5000, 0)], {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: Number.NaN,
    });
    expect(beiNanOverscan.map((k) => k.id)).toEqual(["rand"]);

    const beiInfOverscan = ermittleSichtbareKacheln([kachel("weit", 999999, 999999)], {
      kamera: { x: 0, y: 0, zoom: 1 },
      viewport: standardViewport,
      overscanPx: Number.POSITIVE_INFINITY,
    });
    expect(beiInfOverscan.map((k) => k.id)).toEqual(["weit"]);
  });

  it("culls a 100-tile grid accurately and quickly", () => {
    // 10x10 grid: each tile 200x150 placed every 300px horizontally and 250px vertically.
    const kacheln: KachelGeometrie[] = [];
    for (let zeile = 0; zeile < 10; zeile++) {
      for (let spalte = 0; spalte < 10; spalte++) {
        kacheln.push(kachel(`k-${zeile}-${spalte}`, spalte * 300, zeile * 250, 200, 150));
      }
    }

    const start = performance.now();
    const sichtbar = ermittleSichtbareKacheln(kacheln, {
      kamera: { x: -600, y: -500, zoom: 1 },
      viewport: { breite: 800, hoehe: 600 },
      overscanPx: 0,
      fokusId: "k-9-9",
    });
    const dauerMs = performance.now() - start;

    // World viewport is [600..1400] x [500..1100]:
    // Columns with [spalte*300, spalte*300+200] intersecting [600..1400]: spalte 2, 3, 4 (600..800, 900..1100, 1200..1400).
    // Rows with [zeile*250, zeile*250+150] intersecting [500..1100]: zeile 2, 3, 4 (500..650, 750..900, 1000..1150).
    // 3 * 3 = 9 visible tiles + 1 focused offscreen tile ("k-9-9") = 10 total.
    expect(sichtbar).toHaveLength(10);
    expect(sichtbar.map((k) => k.id)).toEqual([
      "k-2-2",
      "k-2-3",
      "k-2-4",
      "k-3-2",
      "k-3-3",
      "k-3-4",
      "k-4-2",
      "k-4-3",
      "k-4-4",
      "k-9-9",
    ]);
    expect(dauerMs).toBeLessThan(50);
  });
});
