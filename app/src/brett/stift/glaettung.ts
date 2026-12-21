import { pressureWidth, type StiftPunkt } from "./eingabe";

const r1 = (n: number) => Math.round(n * 10) / 10 + 0;

export const STANDARD_GLAETTUNG_ALPHA = 0.65;
export const WINKEL_SNAP_GRAD = 15;

/**
 * Lightweight, low-latency 1-pole jitter filter for real-time stylus input: keeps 65% of each
 * new sample by default to suppress 1–2 px digitizer tremor without noticeable trailing lag.
 */
export function glaetteStiftPunkt(
  vor: StiftPunkt,
  neu: StiftPunkt,
  alpha = STANDARD_GLAETTUNG_ALPHA,
): StiftPunkt {
  if (!Number.isFinite(alpha) || alpha >= 1) return neu;
  const a = Math.max(0.05, alpha);
  return {
    x: r1(vor.x + (neu.x - vor.x) * a),
    y: r1(vor.y + (neu.y - vor.y) * a),
    pressure: neu.pressure,
  };
}

/** Smooths interior points of a captured stroke while keeping start and end points exact. */
export function glaetteStrichPunkte(
  punkte: readonly StiftPunkt[],
  alpha = STANDARD_GLAETTUNG_ALPHA,
): StiftPunkt[] {
  if (punkte.length <= 2) return punkte.map((p) => ({ ...p }));
  const out: StiftPunkt[] = [{ ...punkte[0] }];
  for (let i = 1; i < punkte.length - 1; i++) {
    out.push(glaetteStiftPunkt(out[i - 1], punkte[i], alpha));
  }
  out.push({ ...punkte[punkte.length - 1] });
  return out;
}

/**
 * Snaps a straight line's endpoint from `start` toward `ziel` to the nearest multiple of
 * `schrittGrad` (default 15°) while keeping the original segment length and endpoint pressure.
 * Set `schrittGrad <= 0` to keep an unconstrained straight line.
 */
export function rasteGeradeAufWinkel(
  start: Pick<StiftPunkt, "x" | "y">,
  ziel: StiftPunkt,
  schrittGrad = WINKEL_SNAP_GRAD,
): StiftPunkt {
  const dx = ziel.x - start.x;
  const dy = ziel.y - start.y;
  const laenge = Math.hypot(dx, dy);
  if (laenge === 0 || !Number.isFinite(schrittGrad) || schrittGrad <= 0) return ziel;
  const schrittRad = (schrittGrad * Math.PI) / 180;
  const winkel = Math.atan2(dy, dx);
  const gerastet = Math.round(winkel / schrittRad) * schrittRad;
  return {
    x: r1(start.x + Math.cos(gerastet) * laenge),
    y: r1(start.y + Math.sin(gerastet) * laenge),
    pressure: ziel.pressure,
  };
}

export interface DruckSegment {
  d: string;
  width: number;
}

/**
 * Builds a C1-continuous SVG path using midpoint quadratic Bézier smoothing:
 * - 1 point: closed dot (`M x,y z`)
 * - 2 points: straight segment (`M x0,y0 L x1,y1`)
 * - 3 points: single quadratic Bézier (`M p0 Q p1 p2`)
 * - 4+ points: line to first midpoint, quadratic Bézier segments through each interior point to the
 *   next midpoint, and closing line to the final point.
 */
export function smoothSvgPath(
  points: readonly [number, number][],
  scale = 1,
  originX = 0,
  originY = 0,
): string {
  const n = points.length;
  if (n === 0) return "";
  const sx = (x: number) => r1((x - originX) * scale);
  const sy = (y: number) => r1((y - originY) * scale);
  const x0 = sx(points[0][0]);
  const y0 = sy(points[0][1]);
  if (n === 1) return `M${x0},${y0}z`;
  const x1 = sx(points[1][0]);
  const y1 = sy(points[1][1]);
  if (n === 2) return `M${x0},${y0}L${x1},${y1}`;
  if (n === 3) {
    const x2 = sx(points[2][0]);
    const y2 = sy(points[2][1]);
    return `M${x0},${y0}Q${x1},${y1} ${x2},${y2}`;
  }
  const parts: string[] = [`M${x0},${y0}`, `L${r1((x0 + x1) / 2)},${r1((y0 + y1) / 2)}`];
  for (let i = 1; i < n - 1; i++) {
    const cx = sx(points[i][0]);
    const cy = sy(points[i][1]);
    const nx = sx(points[i + 1][0]);
    const ny = sy(points[i + 1][1]);
    parts.push(`Q${cx},${cy} ${r1((cx + nx) / 2)},${r1((cy + ny) / 2)}`);
  }
  parts.push(`L${sx(points[n - 1][0])},${sy(points[n - 1][1])}`);
  return parts.join("");
}

/** True when a pen stroke carries non-uniform pressure that warrants per-segment width rendering. */
export function hasVariablePressure(points: readonly StiftPunkt[], pointerType?: string): boolean {
  if (pointerType !== "pen" || points.length === 0) return false;
  return points.some((p) => p.pressure !== 0.5);
}

/**
 * Splits a pressure-sensitive stroke into C1-continuous quadratic Bézier segments, each carrying
 * its own pressure-derived stroke width.
 */
export function smoothPressureSegments(
  points: readonly StiftPunkt[],
  pointerType?: string,
  baseWidth = 2,
): DruckSegment[] {
  const n = points.length;
  if (n === 0) return [];
  const p = (i: number) => [r1(points[i].x), r1(points[i].y)] as const;
  const w = (pressure: number) => Math.round(pressureWidth(pressure, pointerType, baseWidth) * 100) / 100;
  const [x0, y0] = p(0);
  if (n === 1) return [{ d: `M${x0},${y0}z`, width: w(points[0].pressure) }];
  const [x1, y1] = p(1);
  if (n === 2) {
    return [{ d: `M${x0},${y0}L${x1},${y1}`, width: w((points[0].pressure + points[1].pressure) / 2) }];
  }
  const out: DruckSegment[] = [];
  let prevMx = r1((x0 + x1) / 2);
  let prevMy = r1((y0 + y1) / 2);
  out.push({ d: `M${x0},${y0}L${prevMx},${prevMy}`, width: w((points[0].pressure + points[1].pressure) / 2) });
  for (let i = 1; i < n - 1; i++) {
    const [cx, cy] = p(i);
    const [nx, ny] = p(i + 1);
    const mx = r1((cx + nx) / 2);
    const my = r1((cy + ny) / 2);
    out.push({ d: `M${prevMx},${prevMy}Q${cx},${cy} ${mx},${my}`, width: w(points[i].pressure) });
    prevMx = mx;
    prevMy = my;
  }
  const [lx, ly] = p(n - 1);
  out.push({
    d: `M${prevMx},${prevMy}L${lx},${ly}`,
    width: w((points[n - 2].pressure + points[n - 1].pressure) / 2),
  });
  return out;
}

/** Euclidean distance from point (px, py) to line segment (ax, ay)–(bx, by). */
export function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function orient(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: readonly [number, number], b: readonly [number, number], p: readonly [number, number]): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - 1e-9 &&
    p[0] <= Math.max(a[0], b[0]) + 1e-9 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-9 &&
    p[1] <= Math.max(a[1], b[1]) + 1e-9
  );
}

function segmentsIntersect(
  a1: readonly [number, number],
  a2: readonly [number, number],
  b1: readonly [number, number],
  b2: readonly [number, number],
): boolean {
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  if (Math.abs(o1) < 1e-9 && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) < 1e-9 && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) < 1e-9 && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) < 1e-9 && onSegment(b1, b2, a2)) return true;
  return false;
}

/** Minimum Euclidean distance between two line segments; 0 when they intersect. */
export function segmentToSegmentDistance(
  a1: readonly [number, number],
  a2: readonly [number, number],
  b1: readonly [number, number],
  b2: readonly [number, number],
): number {
  if (segmentsIntersect(a1, a2, b1, b2)) return 0;
  return Math.min(
    pointToSegmentDistance(a1[0], a1[1], b1[0], b1[1], b2[0], b2[1]),
    pointToSegmentDistance(a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]),
    pointToSegmentDistance(b1[0], b1[1], a1[0], a1[1], a2[0], a2[1]),
    pointToSegmentDistance(b2[0], b2[1], a1[0], a1[1], a2[0], a2[1]),
  );
}

/**
 * Tests whether a swept eraser segment (`eraserFrom` -> `eraserTo`) comes within `tolerance` of
 * any segment (or single point) of `strokePoints`.
 */
export function strokeHitTest(
  eraserFrom: readonly [number, number],
  eraserTo: readonly [number, number],
  strokePoints: readonly [number, number][],
  tolerance: number,
): boolean {
  const n = strokePoints.length;
  if (n === 0 || tolerance < 0) return false;
  if (n === 1) {
    return (
      pointToSegmentDistance(
        strokePoints[0][0],
        strokePoints[0][1],
        eraserFrom[0],
        eraserFrom[1],
        eraserTo[0],
        eraserTo[1],
      ) <= tolerance
    );
  }
  const ex0 = Math.min(eraserFrom[0], eraserTo[0]) - tolerance;
  const ex1 = Math.max(eraserFrom[0], eraserTo[0]) + tolerance;
  const ey0 = Math.min(eraserFrom[1], eraserTo[1]) - tolerance;
  const ey1 = Math.max(eraserFrom[1], eraserTo[1]) + tolerance;
  let sx0 = Infinity;
  let sy0 = Infinity;
  let sx1 = -Infinity;
  let sy1 = -Infinity;
  for (const [x, y] of strokePoints) {
    if (x < sx0) sx0 = x;
    if (y < sy0) sy0 = y;
    if (x > sx1) sx1 = x;
    if (y > sy1) sy1 = y;
  }
  if (sx1 < ex0 || sx0 > ex1 || sy1 < ey0 || sy0 > ey1) return false;
  for (let i = 0; i < n - 1; i++) {
    if (segmentToSegmentDistance(eraserFrom, eraserTo, strokePoints[i], strokePoints[i + 1]) <= tolerance) {
      return true;
    }
  }
  return false;
}

/** Returns every stroke hit by an eraser sweep in the same coordinate system as `punkte`. */
export function hitTestStrokes<T extends { id: string; punkte: readonly [number, number][]; breite?: number }>(
  eraserFrom: readonly [number, number],
  eraserTo: readonly [number, number],
  strokes: readonly T[],
  baseTolerance: number,
  widthScale = 1,
): T[] {
  return strokes.filter((s) =>
    strokeHitTest(eraserFrom, eraserTo, s.punkte, baseTolerance + ((s.breite ?? 0.2) * widthScale) / 2),
  );
}

/**
 * Vector point-eraser: removes only the portion of `strich` touched by the eraser sweep
 * (`eraserFrom` -> `eraserTo`) within `baseTolerance + basisBreite / 2` and splits the remaining
 * stroke into intact fragments. Untouched strokes are returned by reference without copying.
 */
export function radierePunkteAusStrich<
  T extends { id: string; punkte: readonly StiftPunkt[]; basisBreite: number },
>(
  strich: T,
  eraserFrom: readonly [number, number],
  eraserTo: readonly [number, number],
  baseTolerance: number,
  neueId: () => string,
): { geaendert: boolean; teile: T[] } {
  const n = strich.punkte.length;
  if (n === 0) return { geaendert: false, teile: [] };
  const radius = baseTolerance + strich.basisBreite / 2;
  const paare: [number, number][] = strich.punkte.map((p) => [p.x, p.y]);
  if (!strokeHitTest(eraserFrom, eraserTo, paare, radius)) {
    return { geaendert: false, teile: [strich] };
  }
  if (n === 1) return { geaendert: true, teile: [] };

  // Subdivide long segments on hit strokes so erasing across a 2-point line cuts a clean gap.
  const schritt = Math.max(4, radius / 2);
  const dicht: StiftPunkt[] = [strich.punkte[0]];
  for (let i = 0; i < n - 1; i++) {
    const a = strich.punkte[i];
    const b = strich.punkte[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const teileZahl = Math.max(1, Math.ceil(dist / schritt));
    for (let k = 1; k <= teileZahl; k++) {
      const t = k / teileZahl;
      dicht.push({
        x: Math.round((a.x + (b.x - a.x) * t) * 10) / 10,
        y: Math.round((a.y + (b.y - a.y) * t) * 10) / 10,
        pressure: a.pressure + (b.pressure - a.pressure) * t,
      });
    }
  }

  const runs: StiftPunkt[][] = [];
  let aktuell: StiftPunkt[] = [];
  let entfernt = 0;
  for (const pt of dicht) {
    const abstand = pointToSegmentDistance(pt.x, pt.y, eraserFrom[0], eraserFrom[1], eraserTo[0], eraserTo[1]);
    if (abstand <= radius) {
      entfernt += 1;
      if (aktuell.length >= 2) runs.push(aktuell);
      aktuell = [];
    } else {
      aktuell.push(pt);
    }
  }
  if (aktuell.length >= 2) runs.push(aktuell);
  if (entfernt === 0) return { geaendert: false, teile: [strich] };

  return {
    geaendert: true,
    teile: runs.map((punkte) => ({ ...strich, id: neueId(), punkte })),
  };
}
