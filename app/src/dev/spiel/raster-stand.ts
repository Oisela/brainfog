import { useSyncExternalStore } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { BrettEreignis } from "../../brett/api";

// Played state of the whiteboard-grid sketch v2 (DEV only, konzepte/whiteboard-raster.md). The real
// board draws it; edits (move, resize) change only this copy, never the vault.

/** Smart start sizes per kind, in board units (10 px): what the app would lay without the tutor sizing. */
export const STARTGROESSE = {
  frage: { b: 60, h: 34 },
  rechnung: { b: 46, h: 0 },
  tafel: { b: 64, h: 40 },
  pdf: { b: 44, h: 58 },
  text: { b: 40, h: 6 },
} as const;

const PLANUNG = "01SPIEL0000000000PLANUNG01";

export const START_ELEMENTE: BrettLiegend[] = [
  { art: "gruppe", id: "g-theorie", wer: "tutor", farbe: "blau", titel: "T4 Optik · Theorie", x: 2, y: 2, b: 132, h: 62 },
  { art: "text", id: "t-merk", wer: "tutor", groesse: "gross", text: "Brechung an Glas", x: 6, y: 7 },
  { art: "formel", id: "f-snellius", wer: "tutor", farbe: "accent", formel: "$n_1 \\sin\\alpha = n_2 \\sin\\beta$", x: 6, y: 14 },
  {
    art: "frage",
    id: "mc-brewster",
    wer: "tutor",
    text: "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
    optionen: [{ text: "45°" }, { text: "90°", erklaerung: "Genau dann fehlt der p-Anteil im reflektierten Licht." }, { text: "180°" }],
    richtig: [1],
    x: 6,
    y: 24,
    ...STARTGROESSE.frage,
  },
  {
    art: "rechnung",
    id: "r-brewster",
    wer: "tutor",
    titel: "Brewster-Winkel für Glas",
    zeilen: [
      { links: "$\\tan\\theta_B$", zeichen: "=", rechts: "$\\frac{n_2}{n_1}$" },
      { links: "$\\theta_B$", zeichen: "=", rechts: "$\\arctan\\frac{1{,}5}{1}$", warum: "$n_1 = 1$ (Luft)" },
      { links: "$\\theta_B$", zeichen: "≈", rechts: "$56{,}3^\\circ$" },
    ],
    x: 82,
    y: 8,
    b: STARTGROESSE.rechnung.b,
  },
  { art: "gruppe", id: "g-uebung", wer: "tutor", farbe: "gruen", titel: "Übungsblatt 7 · Aufgabe 3", x: 2, y: 70, b: 84, h: 58 },
  { art: "text", id: "t-aufgabe", wer: "tutor", text: "Licht von Luft in Glas (n = 1,5), α = 40°. Wie groß ist β?", b: 70, x: 6, y: 76 },
  {
    art: "strich",
    id: "s-hand",
    wer: "ich",
   
    punkte: [[8, 99], [14, 98.5], [20, 99.5], [26, 98.6], [32, 99.4], [38, 98.7], [44, 99.3], [50, 98.8]],
  },
  { art: "text", id: "t-hand", wer: "ich", text: "sin β = sin 40° / 1,5 ≈ 0,43 → β ≈ 25°", x: 8, y: 94 },
  { art: "pdf", id: "p-skript", wer: "tutor", ziel: "SKRIPT", seite: 14, x: 90, y: 70, ...STARTGROESSE.pdf },
  { art: "brett", id: "b-planung", wer: "ich", ziel: PLANUNG, x: 2, y: 134, b: 40, h: 24 },
];

export type SpielAnsicht = "stunde" | "uebersicht" | "planung" | "protokoll";

export interface RasterSpielStand {
  offen: boolean;
  ansicht: SpielAnsicht;
  /** Moved or resized copies of the other sketch boards, by view. */
  andere: Partial<Record<SpielAnsicht, BrettLiegend[]>>;
  /** The LaTeX workplace is open, zoomed out of the card at this place. */
  latex: DOMRect | null;
  /** The edited LaTeX source; empty = the played one. */
  quelle: string;
  elemente: BrettLiegend[];
  /** The tile the tutor's pointer is at. */
  zeiger: string | null;
  blase: string | null;
  /** A tile being rebuilt shows a veil, not a missing tile. */
  laedt: string | null;
  /** A short explanation the tutor pins to a tile in between, instead of a chat message. */
  zettel: { an: string; text: string } | null;
  /** How many lines of the calculation are shown (line by line). */
  zeilen: number;
  hinweis: string | null;
}

const START: RasterSpielStand = {
  offen: false,
  ansicht: "stunde",
  andere: {},
  latex: null,
  quelle: "",
  elemente: START_ELEMENTE,
  zeiger: "mc-brewster",
  blase: "Schau aufs Lot: welcher Winkel bleibt übrig?",
  laedt: null,
  zettel: null,
  zeilen: 3,
  hinweis: null,
};

let stand: RasterSpielStand = START;
const hoerer = new Set<() => void>();

function setze(teil: Partial<RasterSpielStand>) {
  stand = { ...stand, ...teil };
  for (const h of hoerer) h();
}

/** The three events the board writes for moving, resizing, laying and removing, applied to the copy. */
export function wende(elemente: BrettLiegend[], ev: BrettEreignis): BrettLiegend[] {
  if (ev.art === "brett_aendere") {
    return elemente.map((e) => (e.id === ev.id ? ({ ...e, ...(ev.felder as object) } as BrettLiegend) : e));
  }
  if (ev.art === "brett_lege") {
    const neu = { wer: "ich", ...(ev.element as object) } as BrettLiegend;
    return [...elemente.filter((e) => e.id !== neu.id), neu];
  }
  if (ev.art === "brett_weg") return elemente.filter((e) => e.id !== ev.id);
  return elemente;
}

export const rasterSpiel = {
  oeffne: (teil: Partial<RasterSpielStand> = {}) => setze({ ...START, offen: true, ...teil }),
  schliesse: () => setze({ offen: false }),
  setze,
  stand: () => stand,
  aendern: async (ev: BrettEreignis) => setze({ elemente: wende(stand.elemente, ev) }),
  aendernIn: (ansicht: SpielAnsicht, start: BrettLiegend[]) => async (ev: BrettEreignis) =>
    setze({ andere: { ...stand.andere, [ansicht]: wende(stand.andere[ansicht] ?? start, ev) } }),
};

export function brettStand(elemente: BrettLiegend[], zeilen: number): BrettStand {
  return {
    id: "01SPIEL00000000000RASTER01",
    titel: "Skizze Whiteboard-Raster",
    elemente: elemente.map((e) => (e.art === "rechnung" ? { ...e, zeilen: e.zeilen.slice(0, zeilen) } : e)),
    fremde: [],
    gemeldet: [],
    schritte: [],
    verbindungen: [],
  };
}

export function useRasterSpiel(): RasterSpielStand {
  return useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => stand,
  );
}
