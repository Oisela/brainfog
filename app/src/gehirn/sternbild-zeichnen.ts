import type { SternFarbe } from "./darstellung";
import type { Kamera } from "./kamera";
import type { Wolke, WolkeLinie, WolkePunkt } from "./wolke-kraefte";

// One picture of the constellation. Nothing here keeps state: the view says when a picture is
// needed. The ground stays transparent, the sky of "Heute" shows through, and semantic star colors
// come from tokens.css with night-sky fallbacks.

/** Soft, so the areas stay a breath behind the points. */
export const GEBIET_FARBEN: readonly string[] = ["#9658ac", "#349696", "#ba9642", "#cd7846", "#467dcd"];
export const STANDARD_FARBEN: Record<SternFarbe, string> = {
  allein: "#7be9bb",
  gefuehrt: "#f2c76c",
  offen: "#a5abba",
};
const NEU = "#9accff";
const RING = "#e8bc62";
const WEISS = "#ffffff";
const TEXT = "#eceef3";
const TEXT_LEISE = "#d7dae3";
const TITEL = "#f4f5f8";
const KONTUR = "rgba(21,23,29,.88)";
const KONTUR_TITEL = "rgba(12,15,24,.7)";

/** From this zoom on the points carry their names and the areas give way. */
export const NAMEN_AB = 1.55;
/** Above this many points a reason only shows around a selection: nobody reads them all at once. */
const GRUENDE_BIS = 150;
/** Room around a reason on its line. */
const GRUND_RAND = 44;
const ALPHA_ABSEITS = 0.14;
const ALPHA_PUNKT_ABSEITS = 0.22;
/** Rough box of a name, only for keeping names apart. */
const NAME_B = 96;
const NAME_H = 17;

export interface Bild {
  /** Size of the area in CSS pixels, and device pixels per CSS pixel. */
  b: number;
  h: number;
  dichte: number;
  kamera: Kamera;
  auswahl: number | null;
  hover: number | null;
  /** The points in the eye: all others step back. `null`: all of them. */
  fokus: ReadonlySet<number> | null;
  /** Points that fade, with a ring around them. */
  ringe: ReadonlySet<number>;
  /** How far the rings breathe, in pixels. */
  puls: number;
  /** What came since the last visit, and how strongly it still lights up, 0 to 1. */
  neuPunkte: ReadonlySet<number>;
  neuLinien: ReadonlySet<number>;
  glut: number;
  /** Per point how present it is, 0.45 to 1: long unseen means fainter. */
  blass: readonly number[];
  gebiete: readonly string[];
  schrift: string;
  /** Semantic star colors resolved from `tokens.css`; falls back to night-sky defaults. */
  farben?: Record<SternFarbe, string>;
  /** On the sky of "Heute": calmer typography, lighter font and thinner contour. */
  schlank?: boolean;
}

export function sternRadius(grad: number, k: number): number {
  return (3.6 + Math.min(grad, 6) * 0.55) * Math.sqrt(k);
}

/** Read along the line: the arrow points from what holds to what follows from it. */
export function grundText(l: Pick<WolkeLinie, "art">, gekippt: boolean): string {
  if (l.art === "verwechselbar") return "verwechselbar";
  return gekippt ? "← begründet" : "begründet →";
}

const ort = (k: Kamera, p: WolkePunkt): [number, number] => [p.x * k.k + k.dx, p.y * k.k + k.dy];

function imFokus(b: Bild, i: number): boolean {
  return b.fokus === null || b.fokus.has(i);
}

/**
 * One path per line, on purpose: one big path looks cheaper, but the browser then has to fill a
 * mask of the whole picture for it (measured in a real window: 11 pictures a second at 300 nodes
 * against 55 like this).
 */
function linien(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  w.linien.forEach((l, i) => {
    const [ax, ay] = ort(b.kamera, w.punkte[l.a]);
    const [bx, by] = ort(b.kamera, w.punkte[l.b]);
    const neu = b.neuLinien.has(i) && b.glut > 0;
    c.globalAlpha = imFokus(b, l.a) && imFokus(b, l.b) ? (l.frische === "verblasst" ? 0.5 : 1) : ALPHA_ABSEITS;
    c.strokeStyle = neu ? `rgba(255,255,255,${0.3 + 0.65 * b.glut})` : l.frische === "neu" ? "rgba(255,255,255,.55)" : "rgba(255,255,255,.24)";
    c.lineWidth = neu ? 1 + 0.9 * b.glut : 1;
    c.setLineDash(l.art === "verwechselbar" ? [5, 4] : []);
    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(bx, by);
    c.stroke();
  });
  c.setLineDash([]);
}

/**
 * A reason appears around a selection or on a closer look, and only once its line is long enough
 * on screen. Over the whole sky the same word on every line would say nothing.
 */
function gruende(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  if (b.auswahl === null && (b.kamera.k < NAMEN_AB || w.punkte.length > GRUENDE_BIS)) return;
  c.font = `400 11px ${b.schrift}`;
  c.textAlign = "center";
  c.lineJoin = "round";
  c.lineWidth = 3;
  c.strokeStyle = KONTUR;
  c.fillStyle = TEXT_LEISE;
  const breite = new Map<string, number>();
  for (const l of w.linien) {
    if (!imFokus(b, l.a) || !imFokus(b, l.b)) continue;
    const [ax, ay] = ort(b.kamera, w.punkte[l.a]);
    const [bx, by] = ort(b.kamera, w.punkte[l.b]);
    let winkel = Math.atan2(by - ay, bx - ax);
    const gekippt = winkel > Math.PI / 2 || winkel < -Math.PI / 2;
    if (gekippt) winkel += Math.PI;
    const text = grundText(l, gekippt);
    const b0 = breite.get(text) ?? c.measureText(text).width;
    breite.set(text, b0);
    const frei = Math.hypot(bx - ax, by - ay) - b0 - GRUND_RAND;
    if (frei <= 0) continue;
    c.save();
    c.translate((ax + bx) / 2, (ay + by) / 2);
    c.rotate(winkel);
    c.globalAlpha = Math.min(1, frei / 50);
    c.strokeText(text, 0, -5);
    c.fillText(text, 0, -5);
    c.restore();
  }
  c.globalAlpha = 1;
}

function sterne(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  const farben = b.farben ?? STANDARD_FARBEN;
  w.punkte.forEach((p, i) => {
    const [x, y] = ort(b.kamera, p);
    const r = sternRadius(p.grad, b.kamera.k);
    if (x < -40 || y < -40 || x > b.b + 40 || y > b.h + 40) return;
    const alpha = imFokus(b, i) ? b.blass[i] ?? 1 : ALPHA_PUNKT_ABSEITS;
    if (p.farbe === "offen") {
      // Pale dashed star for topics the learner could still learn (0.8, E3).
      c.globalAlpha = alpha * 0.65;
      c.strokeStyle = farben.offen;
      c.lineWidth = 1.5;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.arc(x, y, r, 0, 6.29);
      c.stroke();
      c.setLineDash([]);
    } else {
      c.fillStyle = farben[p.farbe];
      c.globalAlpha = alpha * 0.2;
      c.beginPath();
      c.arc(x, y, r * 2.4, 0, 6.29);
      c.fill();
      c.globalAlpha = alpha;
      c.beginPath();
      c.arc(x, y, r, 0, 6.29);
      c.fill();
    }
    if (p.frische === "neu") {
      c.strokeStyle = NEU;
      c.lineWidth = 1.2;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.arc(x, y, r + 2, 0, 6.29);
      c.stroke();
      c.setLineDash([]);
    }
    if (b.neuPunkte.has(i) && b.glut > 0) {
      c.globalAlpha = b.glut * 0.35;
      c.fillStyle = NEU;
      c.beginPath();
      c.arc(x, y, r * 3.2, 0, 6.29);
      c.fill();
      c.globalAlpha = b.glut;
      c.strokeStyle = WEISS;
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(x, y, r + 5, 0, 6.29);
      c.stroke();
    }
    if (b.ringe.has(i)) {
      c.globalAlpha = 1;
      c.strokeStyle = RING;
      c.lineWidth = 1.4;
      c.beginPath();
      c.arc(x, y, r + 4 + b.puls, 0, 6.29);
      c.stroke();
    }
    if (i === b.auswahl) {
      c.globalAlpha = 1;
      c.strokeStyle = WEISS;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, y, r + 4, 0, 6.29);
      c.stroke();
    }
  });
  c.globalAlpha = 1;
}

/**
 * Names only where the eye already is, and never on top of each other: what is selected first,
 * then the points with the most lines. At 300 points this is also what keeps a picture cheap.
 */
export function namenReihe(w: Wolke, b: Bild): number[] {
  const alle = b.auswahl !== null || b.fokus !== null ? [...(b.fokus ?? [])] : b.kamera.k > NAMEN_AB ? w.punkte.map((_, i) => i) : [];
  const vorne = [b.auswahl, b.hover].filter((i): i is number => i !== null);
  alle.sort((x, y) => w.punkte[y].grad - w.punkte[x].grad || x - y);
  const belegt = new Set<string>();
  const reihe: number[] = [];
  for (const i of [...vorne, ...alle.filter((i) => !vorne.includes(i))]) {
    const [x, y] = ort(b.kamera, w.punkte[i]);
    if (x < 0 || y < 0 || x > b.b || y > b.h) continue;
    const feld = `${Math.floor(x / NAME_B)}:${Math.floor(y / NAME_H)}`;
    if (belegt.has(feld) && !vorne.includes(i)) continue;
    belegt.add(feld);
    reihe.push(i);
  }
  return reihe;
}

function namen(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  c.font = `${b.schlank ? 400 : 500} 12.5px ${b.schrift}`;
  c.textAlign = "center";
  c.lineJoin = "round";
  c.lineWidth = b.schlank ? 2.5 : 3.5;
  c.strokeStyle = KONTUR;
  c.fillStyle = TEXT;
  for (const i of namenReihe(w, b)) {
    const p = w.punkte[i];
    const [x, y] = ort(b.kamera, p);
    c.strokeText(p.titel, x, y + 19);
    c.fillText(p.titel, x, y + 19);
  }
}

/** The name of each area over its middle: the map of the sky, until something is selected. */
export function gebietOrte(w: Wolke, b: Pick<Bild, "gebiete" | "kamera">): { name: string; x: number; y: number }[] {
  const summen = new Map<number, { x: number; y: number; n: number }>();
  for (const p of w.punkte) {
    if (p.gebiet < 0) continue;
    const s = summen.get(p.gebiet) ?? { x: 0, y: 0, n: 0 };
    s.x += p.x;
    s.y += p.y;
    s.n++;
    summen.set(p.gebiet, s);
  }
  const k = b.kamera;
  return [...summen].flatMap(([g, s]) =>
    s.n < 2 || !b.gebiete[g] ? [] : [{ name: b.gebiete[g], x: (s.x / s.n) * k.k + k.dx, y: (s.y / s.n) * k.k + k.dy }],
  );
}

function gebiete(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  if (b.auswahl !== null || b.kamera.k >= NAMEN_AB) return;
  c.font = `${b.schlank ? 400 : 500} 15px ${b.schrift}`;
  c.textAlign = "center";
  c.lineJoin = "round";
  c.lineWidth = b.schlank ? 3 : 4;
  c.strokeStyle = KONTUR_TITEL;
  c.fillStyle = TITEL;
  for (const g of gebietOrte(w, b)) {
    c.strokeText(g.name, g.x, g.y);
    c.fillText(g.name, g.x, g.y);
  }
}

export function zeichneSternbild(c: CanvasRenderingContext2D, w: Wolke, b: Bild): void {
  c.setTransform(b.dichte, 0, 0, b.dichte, 0, 0);
  c.clearRect(0, 0, b.b, b.h);
  c.globalAlpha = 1;
  linien(c, w, b);
  gruende(c, w, b);
  sterne(c, w, b);
  namen(c, w, b);
  gebiete(c, w, b);
}
