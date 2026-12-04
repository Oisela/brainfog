import type { Kiste } from "./geometrie";
import { kurzText } from "./stand";
import type { StiftBild } from "../tutor/frei/api";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

type Strich = Extract<BrettLiegend, { art: "strich" }>;

const MAX_SEITE = 1200;
const RAND = 20;
const SKALA = 20;

let aktuell: BrettStand | null = null;
// shortcut: sent stroke IDs live only in memory per board, so after an app restart existing strokes go once again; persist per board if that bothers.
const gesendet = new Map<string, Set<string>>();
const lauscher = new Set<() => void>();

const melde = () => {
  for (const l of lauscher) l();
};

const runde = (n: number) => Math.round(n * 10) / 10;

const hatKiste = (e: BrettLiegend): e is BrettLiegend & Kiste =>
  "x" in e && "y" in e && "b" in e && "h" in e && typeof e.b === "number" && typeof e.h === "number";

const ungesendet = (stand: BrettStand, schon?: ReadonlySet<string>): Strich[] =>
  stand.elemente.filter(
    (e): e is Strich => e.art === "strich" && e.wer === "ich" && e.punkte.length > 0 && !schon?.has(e.id),
  );

/**
 * Pure computation of unsent own pen strokes on `stand`: the strokes, their bounding box in board
 * units, and a one-line location naming the enclosing tile if any. `null` when none are unsent.
 */
export function neueStriche(
  stand: BrettStand,
  schon: ReadonlySet<string> = new Set(),
): { striche: Strich[]; rahmen: Kiste; ort: string } | null {
  const striche = ungesendet(stand, schon);
  if (striche.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of striche) {
    for (const [x, y] of s.punkte) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const treffer = stand.elemente.filter(
    (e): e is BrettLiegend & Kiste => hatKiste(e) && mx >= e.x && mx <= e.x + e.b && my >= e.y && my <= e.y + e.h,
  );
  const kachel = treffer.filter((e) => e.art !== "kasten").at(-1) ?? treffer.at(-1);
  const koordinaten = `Striche bei x ${runde(x0)}–${runde(x1)}, y ${runde(y0)}–${runde(y1)}`;
  const ort = kachel
    ? `${koordinaten}, auf der Kachel ${kachel.id} (${kurzText(kachel).replace(/\s+/g, " ").trim()})`
    : koordinaten;
  return { striche, rahmen: { x: x0, y: y0, b: x1 - x0, h: y1 - y0 }, ort };
}

/** Reports the open whiteboard's state to the pen-image tracker; returns a cleanup clearing it. */
export function meldeBrettStand(stand: BrettStand | null): () => void {
  if (aktuell !== stand) {
    aktuell = stand;
    melde();
  }
  return () => {
    if (aktuell === stand && stand !== null) {
      aktuell = null;
      melde();
    }
  };
}

export function abonniereStift(l: () => void): () => void {
  lauscher.add(l);
  return () => {
    lauscher.delete(l);
  };
}

/** Whether the open whiteboard currently has own pen strokes not yet sent to the tutor. */
export function hatNeueStriche(): boolean {
  return !!aktuell && ungesendet(aktuell, gesendet.get(aktuell.id)).length > 0;
}

/** Marks the given stroke IDs as sent on `brettId` once the tutor round succeeded. */
export function merkeStricheGesendet(brettId: string, ids: string[]): void {
  if (ids.length === 0) return;
  let menge = gesendet.get(brettId);
  if (!menge) {
    menge = new Set();
    gesendet.set(brettId, menge);
  }
  for (const id of ids) menge.add(id);
  melde();
}

/** Renders all unsent own strokes on the open whiteboard onto a white PNG canvas (<= 1200 px). */
export function stiftVorbereiten(): { brettId: string; ids: string[]; daten: StiftBild } | null {
  if (!aktuell) return null;
  const gef = neueStriche(aktuell, gesendet.get(aktuell.id));
  if (!gef) return null;
  const { striche, rahmen, ort } = gef;
  const skala = Math.min(SKALA, (MAX_SEITE - 2 * RAND) / Math.max(rahmen.b, rahmen.h, 1));
  const breite = Math.min(MAX_SEITE, Math.max(1, Math.ceil(rahmen.b * skala + 2 * RAND)));
  const hoehe = Math.min(MAX_SEITE, Math.max(1, Math.ceil(rahmen.h * skala + 2 * RAND)));
  const canvas = document.createElement("canvas");
  canvas.width = breite;
  canvas.height = hoehe;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, breite, hoehe);
  ctx.strokeStyle = "#000000";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const sx = (x: number) => (x - rahmen.x) * skala + RAND;
  const sy = (y: number) => (y - rahmen.y) * skala + RAND;
  for (const s of striche) {
    ctx.lineWidth = Math.max(1, (s.breite ?? 0.2) * skala);
    ctx.beginPath();
    const [[x0, y0], ...rest] = s.punkte;
    ctx.moveTo(sx(x0), sy(y0));
    if (rest.length === 0) ctx.lineTo(sx(x0) + 0.01, sy(y0));
    else for (const [x, y] of rest) ctx.lineTo(sx(x), sy(y));
    ctx.stroke();
  }
  const url = canvas.toDataURL("image/png");
  const bild = url.replace(/^data:image\/png;base64,/, "");
  if (!bild || bild === url) return null;
  return { brettId: aktuell.id, ids: striche.map((s) => s.id), daten: { bild, ort } };
}

/** For tests only. */
export function leereStiftGesendet(): void {
  gesendet.clear();
  melde();
}
