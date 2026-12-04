import type { Frische } from "../../../typen/Frische";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KantenArt } from "../../../typen/KantenArt";
import type { KantenStand } from "../../../typen/KantenStand";
import type { Koennen } from "../../../typen/Koennen";
import { sternFarbeVon, type SternFarbe } from "./darstellung";
import type { Rechteck } from "./kamera";
import type { Punkt } from "./layout";

// The force simulation of the cloud. No drawing and no React here, so it can be tested and
// measured on its own. All pairs repel each other: at 300 nodes those are 45 000 pairs, which a
// plain loop handles well below a millisecond, so no tree structure is worth its code.

/** Wanted length of a line; a strong connection pulls its ends closer. */
const LINIE = 70;
const FEDER = 0.1;
const ABSTOSSUNG = 1400;
/** Beyond this distance two nodes no longer feel each other, so far parts can drift apart. */
const REICHWEITE_QUADRAT = 300 * 300;
/** Nodes of a topic stay together, also those without a line between them. */
const THEMA_ZUG = 0.012;
/** Toward the anchor of its area: a color behind the cloud only reads if its nodes stay together. */
const ANKER_ZUG = 0.012;
const REIBUNG = 0.82;
const ABKUEHLUNG = 0.985;
/** Below this the simulation is at rest and costs nothing any more. */
export const ALPHA_RUHE = 0.01;
/** A warm start after a filter or a dragged node: moves, but does not explode. */
export const ALPHA_WARM = 0.35;

export interface WolkePunkt {
  id: string;
  titel: string;
  koennen: Koennen;
  farbe: SternFarbe;
  frische: Frische;
  staerke: number;
  thema: string | null;
  /** Number of the area for the color behind it, -1 for none. */
  gebiet: number;
  ankerX: number;
  ankerY: number;
  /** Number of lines. */
  grad: number;
  r: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Held by the pointer, or put down for good: forces do not move it. */
  fest: boolean;
  /** Direction from its neighbours when it comes in new, from the ID. */
  phase: number;
}

export interface WolkeLinie {
  a: number;
  b: number;
  staerke: number;
  art: KantenArt;
  frische: Frische;
  schluessel: string;
}

export interface Wolke {
  punkte: WolkePunkt[];
  linien: WolkeLinie[];
  /** Node index → indices of its neighbours. */
  nachbarn: number[][];
  index: ReadonlyMap<string, number>;
  alpha: number;
}

/** FNV-1a, for a start position that is the same on every device. */
function streuwert(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

export function radiusVon(grad: number): number {
  return Math.min(16, 4 + 2.2 * Math.sqrt(grad));
}

/** The same line across two looks at the brain. */
export function kantenSchluessel(k: Pick<KantenStand, "von" | "nach" | "art">): string {
  return `${k.von}|${k.nach}|${k.art}`;
}

/** Where the areas sit: spread on a circle, one alone in the middle. */
function ankerVon(gebiete: number, ring: number): (g: number) => { x: number; y: number } {
  return (g) => {
    if (gebiete < 2 || g < 0) return { x: 0, y: 0 };
    const w = (g / gebiete) * 2 * Math.PI - Math.PI / 2;
    return { x: Math.cos(w) * ring, y: Math.sin(w) * ring };
  };
}

/**
 * The cloud of the given nodes. A node that was there before keeps its place, a new one starts
 * beside its neighbours, or else at the place of its topic. Lines to nodes outside are left out.
 * `gebietVon` gives each node its area; without one all nodes share the middle.
 */
export function baueWolke(
  knoten: readonly GehirnKnoten[],
  kanten: readonly KantenStand[],
  alt?: ReadonlyMap<string, Punkt>,
  gebietVon: (k: GehirnKnoten) => number = () => -1,
  farbeVon: (k: GehirnKnoten) => SternFarbe = (k) => sternFarbeVon(k),
): Wolke {
  const index = new Map(knoten.map((k, i) => [k.id, i]));
  const linien: WolkeLinie[] = [];
  const nachbarn: number[][] = knoten.map(() => []);
  for (const k of kanten) {
    const a = index.get(k.von);
    const b = index.get(k.nach);
    if (a === undefined || b === undefined || a === b) continue;
    linien.push({ a, b, staerke: k.staerke, art: k.art, frische: k.frische, schluessel: kantenSchluessel(k) });
    nachbarn[a].push(b);
    nachbarn[b].push(a);
  }

  const themen = [...new Set(knoten.map((k) => k.thema ?? ""))];
  const ring = 42 * Math.sqrt(knoten.length + 1);
  const gebiete = new Set(knoten.map(gebietVon).filter((g) => g >= 0)).size;
  const anker = ankerVon(gebiete, ring * 1.3);
  const mitte = new Map(
    themen.map((t, i) => {
      // The golden angle spreads any number of topics evenly around the middle.
      const w = i * 2.39996;
      const r = ring * Math.sqrt((i + 0.5) / themen.length);
      return [t, { x: Math.cos(w) * r, y: Math.sin(w) * r }];
    }),
  );
  const punkte: WolkePunkt[] = knoten.map((k, i) => {
    const m = mitte.get(k.thema ?? "")!;
    const w = streuwert(k.id) * 2 * Math.PI;
    const d = 30 + streuwert(`${k.id}:r`) * 50;
    const grad = nachbarn[i].length;
    const gebiet = gebietVon(k);
    const a = anker(gebiet);
    const start = alt?.get(k.id) ?? { x: a.x + m.x / 2 + Math.cos(w) * d, y: a.y + m.y / 2 + Math.sin(w) * d };
    return {
      id: k.id,
      titel: k.titel,
      koennen: k.stand.koennen,
      farbe: farbeVon(k),
      frische: k.stand.frische,
      staerke: k.stand.staerke,
      thema: k.thema,
      gebiet,
      ankerX: a.x,
      ankerY: a.y,
      grad,
      r: radiusVon(grad),
      x: start.x,
      y: start.y,
      vx: 0,
      vy: 0,
      fest: false,
      phase: w,
    };
  });
  if (alt) {
    punkte.forEach((p, i) => {
      if (alt.has(p.id)) return;
      const da = nachbarn[i].map((n) => punkte[n]).filter((q) => alt.has(q.id));
      if (da.length === 0) return;
      p.x = da.reduce((s, q) => s + q.x, 0) / da.length + Math.cos(p.phase) * 24;
      p.y = da.reduce((s, q) => s + q.y, 0) / da.length + Math.sin(p.phase) * 24;
    });
  }
  return { punkte, linien, nachbarn, index, alpha: 1 };
}

/** One step of the simulation; cools down by itself. */
export function schritt(w: Wolke): void {
  const { punkte, linien } = w;
  const a = w.alpha;
  const n = punkte.length;

  for (let i = 0; i < n; i++) {
    const p = punkte[i];
    for (let j = i + 1; j < n; j++) {
      const q = punkte[j];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > REICHWEITE_QUADRAT) continue;
      const f = (ABSTOSSUNG * a) / Math.max(d2, 36);
      p.vx -= dx * f;
      p.vy -= dy * f;
      q.vx += dx * f;
      q.vy += dy * f;
    }
  }

  for (const l of linien) {
    const p = punkte[l.a];
    const q = punkte[l.b];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const laenge = LINIE * (1 - 0.35 * l.staerke) + p.r + q.r;
    const f = (FEDER * a * (d - laenge)) / d;
    p.vx += dx * f;
    p.vy += dy * f;
    q.vx -= dx * f;
    q.vy -= dy * f;
  }

  const lage = new Map<string, { x: number; y: number; n: number }>();
  for (const p of punkte) {
    const s = lage.get(p.thema ?? "");
    if (s) {
      s.x += p.x;
      s.y += p.y;
      s.n++;
    } else lage.set(p.thema ?? "", { x: p.x, y: p.y, n: 1 });
  }
  for (const p of punkte) {
    const s = lage.get(p.thema ?? "")!;
    p.vx += (s.x / s.n - p.x) * THEMA_ZUG * a + (p.ankerX - p.x) * ANKER_ZUG * a;
    p.vy += (s.y / s.n - p.y) * THEMA_ZUG * a + (p.ankerY - p.y) * ANKER_ZUG * a;
    p.vx *= REIBUNG;
    p.vy *= REIBUNG;
    if (p.fest) {
      p.vx = 0;
      p.vy = 0;
    } else {
      p.x += p.vx;
      p.y += p.vy;
    }
  }
  w.alpha *= ABKUEHLUNG;
}

/** Runs ahead without showing it, until the given heat or for good. */
export function beruhige(w: Wolke, bis: number = ALPHA_RUHE): void {
  while (w.alpha > bis) schritt(w);
}

export function ruht(w: Wolke): boolean {
  return w.alpha <= ALPHA_RUHE;
}

/** The node at a place of the cloud; a bit of room around it, so small ones can be hit too. */
export function trifft(w: Wolke, x: number, y: number, rand: number): number | null {
  let beste: number | null = null;
  let abstand = Infinity;
  w.punkte.forEach((p, i) => {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= p.r + rand && d < abstand) {
      abstand = d;
      beste = i;
    }
  });
  return beste;
}

export function grenzenVon(w: Wolke, rand = 48): Rechteck {
  if (w.punkte.length === 0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  const x = w.punkte.map((p) => p.x);
  const y = w.punkte.map((p) => p.y);
  return {
    x0: Math.min(...x) - rand,
    y0: Math.min(...y) - rand,
    x1: Math.max(...x) + rand,
    y1: Math.max(...y) + rand,
  };
}

export function positionen(w: Wolke): Map<string, Punkt> {
  return new Map(w.punkte.map((p) => [p.id, { x: p.x, y: p.y }]));
}
