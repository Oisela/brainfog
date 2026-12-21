import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { feldVon, signal } from "./felder";

const text = (id: string, schritt: number | undefined, t = "kurz", wer: "tutor" | "ich" = "tutor"): BrettLiegend =>
  ({ art: "text", id, wer, schritt, x: 0, y: 0, text: t }) as BrettLiegend;

const hexZuRgb = (hex: string): [number, number, number] => {
  const voll = hex.replace("#", "").trim();
  const n = parseInt(voll, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const luminanz = (rgb: [number, number, number]) => {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const kontrast = (a: [number, number, number], b: [number, number, number]) => {
  const [l1, l2] = [luminanz(a), luminanz(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};
const mische = (a: [number, number, number], b: [number, number, number], p: number): [number, number, number] => [
  Math.round(a[0] * p + b[0] * (1 - p)),
  Math.round(a[1] * p + b[1] * (1 - p)),
  Math.round(a[2] * p + b[2] * (1 - p)),
];
const parseTokens = (css: string, re: RegExp) => {
  const out: Record<string, string> = {};
  const block = css.match(re)?.[1] ?? "";
  for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
};

describe("Felder (0.8.55, D2)", () => {
  it("reads the field of a box title, so the tutor can point at „Feld B“", () => {
    expect(feldVon("Feld B: Skizze & Wirkmodell")).toBe("B");
    expect(feldVon("feld d")).toBe("D");
    expect(feldVon("Feldlinien")).toBeUndefined();
    expect(feldVon("Feld E")).toBeUndefined();
    expect(feldVon(undefined)).toBeUndefined();
  });
});

describe("Signalling: das Neueste hervorheben", () => {
  it("marks the newest step's tutor elements active", () => {
    expect(signal([text("a", 1), text("b", 2), text("c", 3), text("d", 3)])).toEqual(["c", "d"]);
  });

  it("highlights at most the last two of a step that laid more (segmenting)", () => {
    expect(signal([text("a", 1), text("b", 1), text("c", 1)])).toEqual(["b", "c"]);
  });

  it("follows the tutor's gaze when there is one", () => {
    expect(signal([text("a", 1), text("b", 2)], { id: "a" })).toEqual(["a"]);
  });

  it("leaves the learner's own writing alone", () => {
    expect(signal([text("a", 1), text("m", 1, "meins", "ich"), text("b", 2)])).toEqual(["b"]);
    expect(signal([text("a", undefined), text("m", undefined, "meins", "ich"), text("b", undefined)])).toEqual(["a", "b"]);
  });

  it("highlights up to the last two tutor content elements on a 4-field board without steps or gaze", () => {
    const kasten = (id: string, titel: string, schritt?: number): BrettLiegend =>
      ({ art: "kasten", id, wer: "tutor", schritt, x: 0, y: 0, b: 48, h: 30, titel }) as BrettLiegend;
    const felder = [
      kasten("FA", "Feld A: Gegeben & Annahmen"),
      kasten("FB", "Feld B: Skizze & Wirkmodell"),
      kasten("FC", "Feld C: Schritte & Gleichungen"),
      kasten("FD", "Feld D: Grenzfall & Fazit"),
    ];
    expect(signal(felder)).toEqual([]);
    expect(signal([...felder, text("t1", undefined)])).toEqual(["t1"]);
    expect(signal([...felder, text("t1", undefined), text("t2", undefined)])).toEqual(["t1", "t2"]);
    expect(signal([...felder, text("t1", undefined), text("t2", undefined), text("t3", undefined)])).toEqual(["t2", "t3"]);
    expect(signal([...felder, text("t1", undefined), text("t2", undefined), text("m", undefined, "meins", "ich")])).toEqual(["t1", "t2"]);
    // Field boxes are frame, not drawing, also when they carry the same step number as one element.
    const felderMitSchritt = felder.map((f) => ({ ...f, schritt: 1 }));
    expect(signal([...felderMitSchritt, text("t1", 1)])).toEqual(["t1"]);
    expect(signal([...felderMitSchritt, text("t1", undefined)])).toEqual(["t1"]);
    // Explicit gaze still targets a field box if requested.
    expect(signal(felder, { id: "FB" })).toEqual(["FB"]);
  });

  it("follows the gaze to a block tile, which has no step, and not to an old step", () => {
    expect(signal([text("a", 1), text("k1", undefined), text("k2", undefined)], { id: "k2", mit: ["k1"] })).toEqual(["k1", "k2"]);
  });
});

describe("Übersetzungshilfe, Bruchstellen & Feld C CSS (0.8.56, D2b)", () => {
  it("keeps felder.css token-only and contrast-safe in light and dark mode", () => {
    const felderCss = fs.readFileSync(path.resolve(__dirname, "felder.css"), "utf8");
    const tokensCss = fs.readFileSync(path.resolve(__dirname, "../design/tokens.css"), "utf8");
    const ohneKommentare = felderCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(ohneKommentare).not.toMatch(/\brgba?\(/);
    expect(ohneKommentare).not.toMatch(/(margin|padding|gap|inset)[^;]*\b[0-9]+px/);
    expect(ohneKommentare).not.toMatch(/\bfont-size:\s*[0-9]+px/);
    expect(ohneKommentare).not.toMatch(/\bz-index:\s*[0-9]+/);
    expect(ohneKommentare).toContain("var(--bad)");
    expect(ohneKommentare).toContain("Bruchstelle");
    expect(ohneKommentare).not.toMatch(/\btransition:\s*all\b/);

    const prozentMatch = ohneKommentare.match(/color-mix\(in srgb,\s*var\(--bad\)\s*(\d+)%,\s*var\(--sheet\)\)/);
    expect(prozentMatch, "color-mix for --bad in felder.css").toBeTruthy();
    const p = parseInt(prozentMatch![1], 10) / 100;
    const hell = parseTokens(tokensCss, /:root\s*\{([^}]+)\}/);
    const dunkel = { ...hell, ...parseTokens(tokensCss, /:root\[data-theme="dunkel"\]\s*\{([^}]+)\}/) };
    for (const [welt, t] of [["hell", hell], ["dunkel", dunkel]] as const) {
      const bg = mische(hexZuRgb(t["--bad"]), hexZuRgb(t["--sheet"]), p);
      expect(kontrast(hexZuRgb(t["--bad"]), bg), `${welt}: --bad on Bruchstelle bg`).toBeGreaterThanOrEqual(4.5);
      expect(kontrast(hexZuRgb(t["--ink"]), bg), `${welt}: --ink on Bruchstelle bg`).toBeGreaterThanOrEqual(4.5);
      expect(kontrast(hexZuRgb(t["--muted"]), hexZuRgb(t["--faint"])), `${welt}: --muted on Feld C cover`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
