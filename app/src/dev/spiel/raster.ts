import type { BrettLiegend } from "../../../../typen/BrettLiegend";

// Raster and tiles of the sketch v4 (DEV only): every tile kind has a fixed start size and a fixed place for
// its buttons; a raster has places, and the app computes their sizes from the tiles the tutor orders.
// shortcut: plain functions over played data; the real rules belong in lern-core so tutor, MCP and app agree.

export interface KachelArt {
  name: string;
  was: string;
  /** Start size in board units (10 px). */
  b: number;
  h: number;
  knoepfe: string;
}

export const KACHEL_ARTEN = {
  tafel: { name: "Tafel", was: "HTML: kurze Erklärung, Formeln, Skizze", b: 40, h: 26, knoepfe: "oben rechts: neu laden · groß" },
  applet: { name: "Simulation", was: "Applet mit Reglern", b: 56, h: 34, knoepfe: "oben rechts: neu laden · groß, Regler unten" },
  rechnung: { name: "Rechnung", was: "Mathe Zeile für Zeile, geprüft", b: 40, h: 22, knoepfe: "unten: nächste Zeile · prüfen" },
  frage: { name: "Multiple Choice", was: "Frage mit Antworten", b: 46, h: 30, knoepfe: "unten: Antwort senden" },
  formel: { name: "Formel", was: "eine Formel zum Merken", b: 26, h: 8, knoepfe: "keine (Rechtsklick)" },
  pdf: { name: "PDF", was: "eine Seite oder das ganze Skript", b: 44, h: 58, knoepfe: "oben: Seite · rechts öffnen" },
  loesungsblatt: { name: "Lösungsblatt", was: "A4 zum Schreiben", b: 56, h: 78, knoepfe: "oben: prüfen · neue Seite" },
  brett: { name: "Whiteboard-Vorschau", was: "kleines Bild eines anderen Whiteboards", b: 30, h: 20, knoepfe: "Klick: hinein" },
} satisfies Record<string, KachelArt>;

export type KachelArtId = keyof typeof KACHEL_ARTEN;

export interface Kasten {
  x: number;
  y: number;
  b: number;
  h: number;
}

// Gap = 4 board units (40 px) stays strictly above BrettFlaeche's ABSTAND_MIN (32 px) so `entzerre` never pushes matrix tiles apart.
const LUECKE = 4;
// Title sits outside above the frame (Alessio 16. 12.); uniform padding on all 4 sides prevents clipping.
const KOPF = 3;

/** Standard 1×1 matrix cell size in board units (10 px); tiles span clean multiples (1×1, 2×1, 1×2, 2×2, 2×3). */
export const MATRIX_ZELLE = { b: 56, h: 44 } as const;

export interface MatrixZelle {
  col: number;
  row: number;
  spanB?: number;
  spanH?: number;
}

/**
 * Computes exact, non-overlapping pixel-grid boxes for a fixed Matrix-Raster (Alessio 16. 12.):
 * the tutor only picks `(col, row, spanB, spanH)` and never positions tiles manually.
 */
export function matrixPlaetze(
  x: number,
  y: number,
  zellen: readonly MatrixZelle[],
  einheit: { b: number; h: number } = MATRIX_ZELLE,
  luecke = LUECKE,
  rand = KOPF,
) {
  let maxSpalte = 1;
  let maxZeile = 1;
  const kisten: Kasten[] = zellen.map((z) => {
    const sb = Math.max(1, z.spanB ?? 1);
    const sh = Math.max(1, z.spanH ?? 1);
    maxSpalte = Math.max(maxSpalte, z.col + sb);
    maxZeile = Math.max(maxZeile, z.row + sh);
    return {
      x: x + rand + z.col * (einheit.b + luecke),
      y: y + rand + z.row * (einheit.h + luecke),
      b: sb * einheit.b + (sb - 1) * luecke,
      h: sh * einheit.h + (sh - 1) * luecke,
    };
  });
  const rahmen: Kasten = {
    x,
    y,
    b: rand * 2 + maxSpalte * einheit.b + (maxSpalte - 1) * luecke,
    h: rand * 2 + maxZeile * einheit.h + (maxZeile - 1) * luecke,
  };
  return { kisten, rahmen, spalten: maxSpalte, zeilen: maxZeile };
}

/**
 * Places of a raster with `spalten` columns for these start sizes, in order: each column as wide as its
 * widest tile, each row as high as its highest. The raster's own size follows from them.
 */
export function plaetze(x: number, y: number, spalten: number, groessen: readonly { b: number; h: number }[], luecke = LUECKE) {
  const zeilen = Math.ceil(groessen.length / spalten);
  const breite = Array.from({ length: spalten }, (_, s) => Math.max(0, ...groessen.filter((_, i) => i % spalten === s).map((g) => g.b)));
  const hoehe = Array.from({ length: zeilen }, (_, z) => Math.max(0, ...groessen.filter((_, i) => Math.floor(i / spalten) === z).map((g) => g.h)));
  const links = (s: number) => x + luecke + breite.slice(0, s).reduce((a, v) => a + v + luecke, 0);
  const oben = (z: number) => y + KOPF + hoehe.slice(0, z).reduce((a, v) => a + v + luecke, 0);
  const zellen = Array.from({ length: spalten * zeilen }, (_, i) => ({
    x: links(i % spalten),
    y: oben(Math.floor(i / spalten)),
    b: breite[i % spalten],
    h: hoehe[Math.floor(i / spalten)],
  }));
  const rahmen = { x, y, b: links(spalten) - x, h: oben(zeilen) - y };
  return { zellen, rahmen, zeilen };
}

const trifft = (a: Kasten, k: Kasten, abstand: number) =>
  !(a.x + a.b + abstand <= k.x || k.x + k.b + abstand <= a.x || a.y + a.h + abstand <= k.y || k.y + k.h + abstand <= a.y);

/** The free spot nearest to (x, y) where b×h touches none of `belegt`; (x, y) itself when it is free. */
export function naechsterFreierPlatz(belegt: readonly Kasten[], b: number, h: number, x: number, y: number, abstand = 2): { x: number; y: number } {
  let best = { x, y };
  let weite = Infinity;
  for (let yy = 0; yy < 300; yy += 1)
    for (let xx = 0; xx < 240; xx += 1) {
      const d = (xx - x) ** 2 + (yy - y) ** 2;
      if (d < weite && belegt.every((k) => !trifft({ x: xx, y: yy, b, h }, k, abstand))) {
        weite = d;
        best = { x: xx, y: yy };
      }
    }
  return best;
}

export const kastenVon = (el: BrettLiegend, gemessen?: { b: number; h: number }): Kasten | null => {
  if (!("x" in el)) return null;
  const b = ("b" in el && el.b) || gemessen?.b || 0;
  const h = ("h" in el && typeof el.h === "number" && el.h) || gemessen?.h || 0;
  return b && h ? { x: el.x, y: el.y, b, h } : null;
};

// Self-check of the rules (runs once in DEV, cheap).
{
  const p = plaetze(0, 0, 2, [{ b: 10, h: 5 }, { b: 20, h: 8 }, { b: 12, h: 4 }]);
  console.assert(p.zeilen === 2 && p.zellen[1].x === 20 && p.zellen[2].b === 12 && p.rahmen.b === 44, "plaetze", p);
  const m = matrixPlaetze(0, 0, [{ col: 0, row: 0, spanB: 2, spanH: 2 }, { col: 2, row: 0, spanB: 1, spanH: 2 }]);
  console.assert(m.spalten === 3 && m.zeilen === 2 && m.kisten[0].b === 116 && m.kisten[1].x === 123, "matrixPlaetze", m);
  const f = naechsterFreierPlatz([{ x: 0, y: 0, b: 10, h: 10 }], 5, 5, 3, 3);
  console.assert(f.x === 12 || f.y === 12, "naechsterFreierPlatz", f);
}
