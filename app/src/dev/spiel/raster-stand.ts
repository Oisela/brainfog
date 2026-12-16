import { useSyncExternalStore } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { BrettEreignis } from "../../brett/api";
import { KACHEL_ARTEN, kastenVon, naechsterFreierPlatz, plaetze, type Kasten } from "./raster";

// Played state of the whiteboard-grid sketch v2 (DEV only, konzepte/whiteboard-raster.md). The real
// board draws it; edits (move, resize) change only this copy, never the vault.

const PLANUNG = "01SPIEL0000000000PLANUNG01";

// The tutor ordered "2×2" for the theory and "1×2" for the exercise; the app computed the places.
const THEORIE = plaetze(2, 2, 2, [KACHEL_ARTEN.formel, KACHEL_ARTEN.rechnung, KACHEL_ARTEN.frage, KACHEL_ARTEN.tafel]);
const UEBUNG = plaetze(2, THEORIE.rahmen.y + THEORIE.rahmen.h + 4, 1, [{ b: 70, h: 6 }, { b: 70, h: 36 }]);
const [T, U] = [THEORIE.zellen, UEBUNG.zellen];
const relativ = (p: ReturnType<typeof plaetze>) => p.zellen.map((z) => ({ ...z, x: z.x - p.rahmen.x, y: z.y - p.rahmen.y }));

/** Places of each raster, relative to its corner, so they follow when the raster is moved. */
export const PLAETZE: Record<string, Kasten[]> = { "g-theorie": relativ(THEORIE), "g-uebung": relativ(UEBUNG) };

const hand = U[1].y + 8;

export const START_ELEMENTE: BrettLiegend[] = [
  { art: "gruppe", id: "g-theorie", wer: "tutor", farbe: "blau", titel: "T4 Optik · Theorie · Brechung an Glas", ...THEORIE.rahmen },
  { art: "formel", id: "f-snellius", wer: "tutor", farbe: "accent", formel: "$n_1 \\sin\\alpha = n_2 \\sin\\beta$", x: T[0].x, y: T[0].y },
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
    x: T[1].x,
    y: T[1].y,
    b: T[1].b,
  },
  {
    art: "frage",
    id: "mc-brewster",
    wer: "tutor",
    text: "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
    optionen: [{ text: "45°" }, { text: "90°", erklaerung: "Genau dann fehlt der p-Anteil im reflektierten Licht." }, { text: "180°" }],
    richtig: [1],
    x: T[2].x,
    y: T[2].y,
    b: KACHEL_ARTEN.frage.b,
    h: KACHEL_ARTEN.frage.h,
  },
  { art: "gruppe", id: "g-uebung", wer: "tutor", farbe: "gruen", titel: "Übungsblatt 7 · Aufgabe 3", ...UEBUNG.rahmen },
  { art: "text", id: "t-aufgabe", wer: "tutor", text: "Licht von Luft in Glas (n = 1,5), α = 40°. Wie groß ist β?", b: 70, x: U[0].x, y: U[0].y },
  { art: "text", id: "t-hand", wer: "ich", text: "sin β = sin 40° / 1,5 ≈ 0,43 → β ≈ 25°", x: U[1].x + 2, y: hand - 5 },
  {
    art: "strich",
    id: "s-hand",
    wer: "ich",
    punkte: [6, 12, 18, 24, 30, 36, 42, 48].map((x, i) => [U[1].x + x, hand + (i % 2 ? -0.5 : 0.4)] as [number, number]),
  },
  { art: "pdf", id: "p-skript", wer: "tutor", ziel: "SKRIPT", seite: 14, x: UEBUNG.rahmen.x + UEBUNG.rahmen.b + 4, y: UEBUNG.rahmen.y, ...KACHEL_ARTEN.pdf },
  { art: "brett", id: "b-planung", wer: "ich", ziel: PLANUNG, x: 2, y: UEBUNG.rahmen.y + UEBUNG.rahmen.h + 4, ...KACHEL_ARTEN.brett },
];

export type SpielAnsicht = "stunde" | "uebersicht" | "planung" | "protokoll" | "arten";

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
  /** Places of each raster, relative to its corner. */
  plaetze: Record<string, Kasten[]>;
  /** Off: a tile dropped on another one, or a raster on a raster, moves to the nearest free place. */
  ueberlappen: boolean;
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
  plaetze: PLAETZE,
  ueberlappen: false,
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

const bewegt = new Set<string>();

export const rasterSpiel = {
  oeffne: (teil: Partial<RasterSpielStand> = {}) => setze({ ...START, offen: true, ...teil }),
  schliesse: () => setze({ offen: false }),
  setze,
  stand: () => stand,
  aendern: async (ev: BrettEreignis) => {
    setze({ elemente: wende(stand.elemente, ev) });
    if (ev.art !== "brett_aendere" || stand.ueberlappen) return;
    // A raster's move arrives as one event per tile: give way once they are all in, the raster first.
    if (!bewegt.size)
      window.setTimeout(() => {
        const ids = [...bewegt];
        bewegt.clear();
        const gruppe = ids.find((id) => stand.elemente.find((e) => e.id === id)?.art === "gruppe");
        setze({ elemente: (gruppe ? [gruppe] : ids).reduce((el, id) => ausweichen(el, id, stand.plaetze), stand.elemente) });
      }, 0);
    bewegt.add(String(ev.id));
  },
  aendernIn: (ansicht: SpielAnsicht, start: BrettLiegend[]) => async (ev: BrettEreignis) =>
    setze({ andere: { ...stand.andere, [ansicht]: wende(stand.andere[ansicht] ?? start, ev) } }),
};

const gemessen = (id: string) => {
  const el = document.querySelector<HTMLElement>(`.spiel-brett [data-id="${id}"]`);
  return el ? { b: Math.ceil(el.offsetWidth / 10), h: Math.ceil(el.offsetHeight / 10) } : undefined;
};

/**
 * No overlapping (sketch): a tile dropped on another tile goes into the empty place under its centre or, if
 * there is none, to the nearest free spot; a raster dropped on another raster moves with its tiles.
 */
export function ausweichen(elemente: BrettLiegend[], id: string, plaetze: Record<string, Kasten[]>): BrettLiegend[] {
  const el = elemente.find((e) => e.id === id);
  const k = el && kastenVon(el, gemessen(id));
  if (!el || !k || el.art === "strich") return elemente;
  const gruppen = elemente.filter((e) => e.art === "gruppe");
  const drin = (a: Kasten, r: Kasten) => a.x >= r.x && a.y >= r.y && a.x + a.b <= r.x + r.b && a.y + a.h <= r.y + r.h;
  const kasten = (e: BrettLiegend) => kastenVon(e, gemessen(e.id));
  const schiebe = (ids: Set<string>, dx: number, dy: number) =>
    elemente.map((e) =>
      !ids.has(e.id) ? e
      : e.art === "strich" ? { ...e, punkte: e.punkte.map(([x, y]) => [x + dx, y + dy] as [number, number]) }
      : ({ ...e, x: (e as { x: number }).x + dx, y: (e as { y: number }).y + dy } as BrettLiegend),
    );
  if (el.art === "gruppe") {
    const andere = gruppen.filter((g) => g.id !== id).map(kasten).filter((g) => g !== null);
    const lose = elemente.filter((e) => e.art !== "gruppe" && e.art !== "strich").map(kasten).filter((t) => t && !drin(t, k) && !andere.some((g) => drin(t, g))) as Kasten[];
    const belegt = [...andere, ...lose];
    if (belegt.every((b) => !trifft(k, b))) return elemente;
    const p = naechsterFreierPlatz(belegt, k.b, k.h, k.x, k.y);
    const mit = elemente.filter((e) => e.id === id || (e.art === "strich" ? e.punkte.every(([x, y]) => drin({ x, y, b: 0, h: 0 }, k)) : e.art !== "gruppe" && (() => { const t = kasten(e); return t && drin(t, k); })()));
    return schiebe(new Set(mit.map((e) => e.id)), p.x - k.x, p.y - k.y);
  }
  const belegt = elemente.filter((e) => e.id !== id && e.art !== "gruppe" && e.art !== "strich" && e.wer === "tutor").map(kasten).filter((t) => t !== null);
  if (belegt.every((b) => !trifft(k, b))) return elemente;
  const mitte = { x: k.x + k.b / 2, y: k.y + k.h / 2, b: 0, h: 0 };
  const platz = gruppen
    .flatMap((g) => (plaetze[g.id] ?? []).map((z) => ({ ...z, x: z.x + g.x, y: z.y + (g as { y: number }).y })))
    .find((z) => drin(mitte, z) && belegt.every((b) => !trifft(z, b)));
  const p = platz ?? naechsterFreierPlatz(belegt, k.b, k.h, k.x, k.y);
  return schiebe(new Set([id]), p.x - k.x, p.y - k.y);
}

const trifft = (a: Kasten, k: Kasten) => !(a.x + a.b <= k.x || k.x + k.b <= a.x || a.y + a.h <= k.y || k.y + k.h <= a.y);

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
