import { describe, expect, it, vi } from "vitest";
import { cacheEnden, enden, finde, ohneUmbruch, stueckeAus, type TextStueck } from "./pdf-markierung";

const stueck = (str: string, x: number, y: number, b = 0.4): TextStueck => ({ str, x, y, b, h: 0.02 });

describe("pdf-markierung", () => {
  it("compares without whitespace, hyphens and case, as the core does", () => {
    expect(ohneUmbruch("Brewster-\n  Winkel\u00AD")).toBe("brewsterwinkel");
  });

  it("finds a text with umlauts the PDF's text splits, as the core does", () => {
    // T3, Kap. 2 (2. 12.): the text layer reads "vollst¨ andiger", or "a" with U+0308.
    expect(ohneUmbruch("vollst¨ andiger")).toBe("vollständiger");
    expect(ohneUmbruch("U\u0308ber")).toBe("über");
    const seite = [stueck("Ein Hilbertraum ist ein vollst¨ andiger Vektorraum", 0.1, 0.5)];
    const boxen = finde(seite, "ein vollständiger Vektorraum")!;
    expect(boxen).toHaveLength(1);
    expect(boxen[0].x).toBeCloseTo(0.1 + (0.4 * 20) / 50);
    expect(boxen[0].b).toBeCloseTo((0.4 * 30) / 50);
    expect(finde(seite, "vollstandiger")).toBeNull();
  });

  it("finds a text broken over two lines and boxes its part of each run", () => {
    // "Der Brewster-" on one line, "winkel tan" on the next: 13 and 10 characters.
    const seite = [stueck("Der Brewster-", 0.1, 0.5), stueck("winkel  tan", 0.1, 0.52, 0.2)];
    const boxen = finde(seite, "brewster Winkel")!;
    expect(boxen).toHaveLength(2);
    expect(boxen[0].x).toBeCloseTo(0.1 + (0.4 * 4) / 13);
    expect(boxen[0].b).toBeCloseTo((0.4 * 8) / 13);
    expect(boxen[1]).toMatchObject({ x: 0.1, y: 0.52 });
    expect(boxen[1].b).toBeCloseTo((0.2 * 6) / 11);
    expect(finde(seite, "Brechung")).toBeNull();
    expect(finde(seite, " - ")).toBeNull();
  });

  it("puts a run of pdf.js on the page in fractions from the top left", () => {
    // A page of 600 × 800 points, PDF space from the bottom left (as viewport.convertToViewportPoint turns it).
    const mass = {
      width: 600,
      height: 800,
      convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
    };
    const [s] = stueckeAus([{ str: "Glas", transform: [10, 0, 0, 10, 60, 400], width: 120, height: 10 }], mass);
    expect(s.str).toBe("Glas");
    expect(s.x).toBeCloseTo(0.1);
    expect(s.b).toBeCloseTo(0.2);
    expect(s.y).toBeCloseTo((800 - 408) / 800);
    expect(s.h).toBeCloseTo(10 / 800);
  });
});

describe("measured widths", () => {
  it("cut a part of a run by the width of its characters", () => {
    // A font where "W" is three times as wide as any other letter.
    const g = { font: "", measureText: (t: string) => ({ width: [...t].reduce((n, c) => n + (c === "W" ? 3 : 1), 0) }) as TextMetrics };
    const s = { str: "aWb", x: 0, y: 0, b: 0.5, h: 0.1, enden: enden(g, "aWb", "serif") };
    expect(g.font).toBe("100px serif");
    expect(s.enden).toEqual([0.2, 0.8, 1]);
    const [box] = finde([s], "W")!;
    expect(box.x).toBeCloseTo(0.1);
    expect(box.b).toBeCloseTo(0.3);
    expect(enden(g, "", "serif")).toBeUndefined();
  });

  it("computes lazy enden only for matched partial runs and caches the result", () => {
    const berechneA = vi.fn(() => [0.2, 0.8, 1]);
    const berechneB = vi.fn(() => [0.5, 1]);
    const sA = cacheEnden({ str: "aWb", x: 0, y: 0, b: 0.5, h: 0.1 }, berechneA);
    const sB = cacheEnden({ str: "xy", x: 0, y: 0.2, b: 0.3, h: 0.1 }, berechneB);

    // Whole-run match and unmatched run never measure widths.
    const ganz = finde([sA, sB], "xy")!;
    expect(ganz).toEqual([{ x: 0, y: 0.2, b: 0.3, h: 0.1 }]);
    expect(berechneA).not.toHaveBeenCalled();
    expect(berechneB).not.toHaveBeenCalled();

    // Partial match measures only the matched run, and repeated searches hit the cache.
    const [box1] = finde([sA, sB], "W")!;
    const [box2] = finde([sA, sB], "W")!;
    expect(box1.x).toBeCloseTo(0.1);
    expect(box1.b).toBeCloseTo(0.3);
    expect(box2).toEqual(box1);
    expect(berechneA).toHaveBeenCalledTimes(1);
    expect(berechneB).not.toHaveBeenCalled();
  });
});
