import { KNOTEN_B, KNOTEN_H, type Layout, type Punkt } from "./layout";

/** What the view shows: a point (x, y) of the graph lands at (x * k + dx, y * k + dy). */
export interface Kamera {
  dx: number;
  dy: number;
  k: number;
}

/** The drawing area; the axis (left) and the header (top) lie on top of it. */
export interface Sicht {
  b: number;
  h: number;
  links: number;
  oben: number;
}

export interface Rechteck {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const KLEINSTER_ZOOM = 0.08;
export const GROESSTER_ZOOM = 2.5;
/** From here on titles are readable and shown; below that a node is only its color. */
export const TEXT_AB = 0.5;
const RAND = 24;
/** So much of the graph stays in view, so nobody loses it. */
const REST = 96;

export function klemme(wert: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, wert));
}

export function grenzen(l: Layout): Rechteck {
  return { x0: 0, y0: 0, x1: l.breite, y1: l.hoehe };
}

/** Shows the rectangle whole and centered; never larger than 1:1, a small graph stays calm. */
export function einpassen(r: Rechteck, s: Sicht): Kamera {
  const b = Math.max(1, s.b - s.links - 2 * RAND);
  const h = Math.max(1, s.h - s.oben - 2 * RAND);
  const k = klemme(Math.min(b / Math.max(1, r.x1 - r.x0), h / Math.max(1, r.y1 - r.y0)), KLEINSTER_ZOOM, 1);
  return {
    k,
    dx: s.links + (s.b - s.links - (r.x1 - r.x0) * k) / 2 - r.x0 * k,
    dy: s.oben + (s.h - s.oben - (r.y1 - r.y0) * k) / 2 - r.y0 * k,
  };
}

/** Zooms so that the point (px, py) of the view stays where it is. */
export function zoome(c: Kamera, faktor: number, px: number, py: number): Kamera {
  const k = klemme(c.k * faktor, KLEINSTER_ZOOM, GROESSTER_ZOOM);
  const f = k / c.k;
  return { k, dx: px - (px - c.dx) * f, dy: py - (py - c.dy) * f };
}

/** Zoom by a step of a key or button: around the middle of what is visible. */
export function zoomeMitte(c: Kamera, faktor: number, s: Sicht): Kamera {
  return zoome(c, faktor, (s.links + s.b) / 2, (s.oben + s.h) / 2);
}

export function verschiebe(c: Kamera, dx: number, dy: number): Kamera {
  return { ...c, dx: c.dx + dx, dy: c.dy + dy };
}

/** The graph may leave the view, but a piece of it always stays. */
export function begrenze(c: Kamera, r: Rechteck, s: Sicht): Kamera {
  return {
    k: c.k,
    dx: klemme(c.dx, s.links + REST - r.x1 * c.k, s.b - REST - r.x0 * c.k),
    dy: klemme(c.dy, s.oben + REST - r.y1 * c.k, s.h - REST - r.y0 * c.k),
  };
}

/** Moves only as far as needed to bring a node into view. */
export function zeige(c: Kamera, p: Punkt, s: Sicht): Kamera {
  const x0 = p.x * c.k + c.dx;
  const y0 = p.y * c.k + c.dy;
  const x1 = x0 + KNOTEN_B * c.k;
  const y1 = y0 + KNOTEN_H * c.k;
  const links = s.links + RAND;
  const oben = s.oben + RAND;
  const rechts = s.b - RAND;
  const unten = s.h - RAND;
  const dx = x0 < links ? links - x0 : x1 > rechts ? rechts - x1 : 0;
  const dy = y0 < oben ? oben - y0 : y1 > unten ? unten - y1 : 0;
  return verschiebe(c, dx, dy);
}

export type Richtung = "links" | "rechts" | "hoch" | "runter";

const VEKTOR: Record<Richtung, [number, number]> = {
  links: [-1, 0],
  rechts: [1, 0],
  hoch: [0, -1],
  runter: [0, 1],
};

/**
 * The next node in a direction, for walking through the graph with the keyboard: the nearest
 * one inside a cone around that direction. Straight ahead counts more than off to the side.
 */
export function nachbar(punkte: ReadonlyMap<string, Punkt>, von: string, r: Richtung): string | null {
  const p = punkte.get(von);
  if (!p) return null;
  const [ux, uy] = VEKTOR[r];
  let beste: string | null = null;
  let wert = Infinity;
  for (const [id, q] of punkte) {
    if (id === von) continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const vor = dx * ux + dy * uy;
    const quer = Math.abs(dx * uy) + Math.abs(dy * ux);
    if (vor <= 0 || quer > vor * 2) continue;
    const w = vor + quer * 2;
    if (w < wert) {
      wert = w;
      beste = id;
    }
  }
  return beste;
}

/** The node nearest to the middle of the view: where the keyboard starts without a selection. */
export function mitte(punkte: ReadonlyMap<string, Punkt>, c: Kamera, s: Sicht): string | null {
  const mx = ((s.links + s.b) / 2 - c.dx) / c.k;
  const my = ((s.oben + s.h) / 2 - c.dy) / c.k;
  let beste: string | null = null;
  let wert = Infinity;
  for (const [id, p] of punkte) {
    const w = (p.x + KNOTEN_B / 2 - mx) ** 2 + (p.y + KNOTEN_H / 2 - my) ** 2;
    if (w < wert) {
      wert = w;
      beste = id;
    }
  }
  return beste;
}
