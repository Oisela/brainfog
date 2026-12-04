import type { Kamera } from "./kamera";
import type { Wolke } from "./wolke-kraefte";

// The soft colors of the areas behind the cloud. They are painted small on a canvas of their own
// that lies under the cloud and is scaled up by the browser, which is what melts them into one
// another. Scaling is the compositor's work, so it costs a frame nothing, and painting is only
// needed when places or the camera change: 600 stamps on a canvas a sixth of the size.

/** Size of the small canvas to the area. */
const MASSSTAB = 1 / 6;
/** Reach of one node in units of the cloud. */
const REICHWEITE = 230;
const STEMPEL = 64;
/** The stamps add up, so the more nodes share a place the less each may bring. */
const STAERKE = 3.5;
const STAERKE_MAX = 0.5;

export interface Nebel {
  leinwand: HTMLCanvasElement;
  c: CanvasRenderingContext2D;
  /** One stamp per color, made once. */
  stempel: Map<string, HTMLCanvasElement>;
}

/** `null` where a canvas cannot be drawn on (tests): the cloud then simply has no areas. */
export function neuerNebel(leinwand: HTMLCanvasElement): Nebel | null {
  const c = leinwand.getContext?.("2d");
  return c ? { leinwand, c, stempel: new Map() } : null;
}

/** `#2b55a3` or `#abc` → `43,85,163`. Anything else is a gray, which fits any theme. */
export function rgbVon(farbe: string): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(farbe.trim())?.[1];
  if (!hex) return "128,128,128";
  const voll = hex.length === 3 ? [...hex].map((z) => z + z).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(voll.slice(i, i + 2), 16)).join(",");
}

function stempelVon(n: Nebel, farbe: string): HTMLCanvasElement | null {
  const da = n.stempel.get(farbe);
  if (da) return da;
  const leinwand = document.createElement("canvas");
  leinwand.width = STEMPEL;
  leinwand.height = STEMPEL;
  const c = leinwand.getContext("2d");
  if (!c) return null;
  const mitte = STEMPEL / 2;
  const rgb = rgbVon(farbe);
  const g = c.createRadialGradient(mitte, mitte, 0, mitte, mitte, mitte);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, STEMPEL, STEMPEL);
  n.stempel.set(farbe, leinwand);
  return leinwand;
}

/** Paints the areas in the given colors for a view of `b` × `h` pixels. */
export function maleNebel(n: Nebel, w: Wolke, kam: Kamera, gebiete: readonly string[], b: number, h: number): void {
  const breite = Math.ceil(b * MASSSTAB);
  const hoehe = Math.ceil(h * MASSSTAB);
  if (n.leinwand.width !== breite || n.leinwand.height !== hoehe) {
    n.leinwand.width = breite;
    n.leinwand.height = hoehe;
  }
  const c = n.c;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = "source-over";
  c.clearRect(0, 0, breite, hoehe);
  if (gebiete.length === 0) return;
  c.globalCompositeOperation = "lighter";
  const r = REICHWEITE * kam.k * MASSSTAB;
  const staerke = Math.min(STAERKE_MAX, STAERKE / Math.sqrt(Math.max(1, w.punkte.length)));
  for (const p of w.punkte) {
    if (p.gebiet < 0) continue;
    const x = (p.x * kam.k + kam.dx) * MASSSTAB;
    const y = (p.y * kam.k + kam.dy) * MASSSTAB;
    if (x < -r || y < -r || x > breite + r || y > hoehe + r) continue;
    const stempel = stempelVon(n, gebiete[p.gebiet % gebiete.length]);
    if (!stempel) continue;
    c.globalAlpha = staerke;
    c.drawImage(stempel, x - r, y - r, 2 * r, 2 * r);
  }
  c.globalAlpha = 1;
}
