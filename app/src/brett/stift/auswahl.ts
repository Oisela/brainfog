import { segmentToSegmentDistance } from "./glaettung";
import type { SchreibStrich } from "./seiten";
import { staerkeZuBreite, type StiftWerkzeugStand } from "./werkzeug";

export const AUSWAHL_PADDING = 6;

export interface StrichBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10 + 0;

/** Normalizes two corner points into an axis-aligned box. */
export function normalisiereBox(
  a: readonly [number, number],
  b: readonly [number, number],
): StrichBox {
  return {
    minX: Math.min(a[0], b[0]),
    minY: Math.min(a[1], b[1]),
    maxX: Math.max(a[0], b[0]),
    maxY: Math.max(a[1], b[1]),
  };
}

/** Tests whether point `p` lies inside `box` (expanded by `toleranz`). */
export function punktInBox(
  p: readonly [number, number],
  box: StrichBox,
  toleranz = 0,
): boolean {
  return (
    p[0] >= box.minX - toleranz &&
    p[0] <= box.maxX + toleranz &&
    p[1] >= box.minY - toleranz &&
    p[1] <= box.maxY + toleranz
  );
}

/** Computes the axis-aligned bounding box of one stroke including its half-width. */
export function strichBounds(strich: Pick<SchreibStrich, "punkte" | "basisBreite">): StrichBox | null {
  if (strich.punkte.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of strich.punkte) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const halb = strich.basisBreite / 2;
  return { minX: minX - halb, minY: minY - halb, maxX: maxX + halb, maxY: maxY + halb };
}

/** Computes the union bounding box of all strokes whose IDs are in `ids`. */
export function auswahlBounds(
  striche: readonly SchreibStrich[],
  ids: ReadonlySet<string>,
): StrichBox | null {
  if (ids.size === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let gefunden = false;
  for (const s of striche) {
    if (!ids.has(s.id)) continue;
    const b = strichBounds(s);
    if (!b) continue;
    gefunden = true;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return gefunden ? { minX, minY, maxX, maxY } : null;
}

function boxUeberlappt(a: StrichBox, b: StrichBox): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

function segmentSchneidetBox(
  a: readonly [number, number],
  b: readonly [number, number],
  box: StrichBox,
  halb: number,
): boolean {
  if (punktInBox(a, box, halb) || punktInBox(b, box, halb)) return true;
  const tl: [number, number] = [box.minX, box.minY];
  const tr: [number, number] = [box.maxX, box.minY];
  const br: [number, number] = [box.maxX, box.maxY];
  const bl: [number, number] = [box.minX, box.maxY];
  return (
    segmentToSegmentDistance(a, b, tl, tr) <= halb ||
    segmentToSegmentDistance(a, b, tr, br) <= halb ||
    segmentToSegmentDistance(a, b, br, bl) <= halb ||
    segmentToSegmentDistance(a, b, bl, tl) <= halb
  );
}

/** Returns IDs of all strokes whose points or segments intersect `box`. */
export function stricheInBox(striche: readonly SchreibStrich[], box: StrichBox): Set<string> {
  const treffer = new Set<string>();
  for (const s of striche) {
    const sb = strichBounds(s);
    if (!sb || !boxUeberlappt(sb, box)) continue;
    const halb = s.basisBreite / 2;
    const pts = s.punkte;
    if (pts.length === 1) {
      if (punktInBox([pts[0].x, pts[0].y], box, halb)) treffer.add(s.id);
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentSchneidetBox([pts[i].x, pts[i].y], [pts[i + 1].x, pts[i + 1].y], box, halb)) {
        treffer.add(s.id);
        break;
      }
    }
  }
  return treffer;
}

/** Translates selected strokes by `(dx, dy)` while keeping untouched strokes by reference. */
export function verschiebeStriche(
  striche: readonly SchreibStrich[],
  ids: ReadonlySet<string>,
  dx: number,
  dy: number,
): SchreibStrich[] {
  if (ids.size === 0 || (dx === 0 && dy === 0)) return striche as SchreibStrich[];
  let geaendert = false;
  const neu = striche.map((s) => {
    if (!ids.has(s.id)) return s;
    geaendert = true;
    return {
      ...s,
      punkte: s.punkte.map((p) => ({
        x: r1(p.x + dx),
        y: r1(p.y + dy),
        pressure: p.pressure,
      })),
    };
  });
  return geaendert ? neu : (striche as SchreibStrich[]);
}

/** Returns shifted copies of the selected strokes with fresh IDs (originals excluded). */
export function dupliziereStriche(
  striche: readonly SchreibStrich[],
  ids: ReadonlySet<string>,
  dx: number,
  dy: number,
  neueId: () => string,
): SchreibStrich[] {
  return verschiebeStriche(striche.filter((s) => ids.has(s.id)), ids, dx, dy).map((s) => ({ ...s, id: neueId() }));
}

/** Applies color and/or width to the selected strokes (markers get marker width); returns `striche` itself if nothing changes. */
export function formatiereStriche(
  striche: SchreibStrich[],
  ids: ReadonlySet<string>,
  { farbe, staerke }: Partial<Pick<StiftWerkzeugStand, "farbe" | "staerke">>,
): SchreibStrich[] {
  let geaendert = false;
  const neu = striche.map((s) => {
    if (!ids.has(s.id)) return s;
    const neueFarbe = farbe ?? s.farbe;
    const basisBreite = staerke ? staerkeZuBreite(staerke, s.art) : s.basisBreite;
    if (neueFarbe === s.farbe && basisBreite === s.basisBreite) return s;
    geaendert = true;
    return { ...s, farbe: neueFarbe, basisBreite };
  });
  return geaendert ? neu : striche;
}
