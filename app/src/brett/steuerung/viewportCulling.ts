// Deterministic viewport culling for large boards.
// Matches the board CSS transform `translate(x, y) scale(zoom)` where `screen = world * zoom + (x, y)`.

export const STANDARD_OVERSCAN_PX = 250;

export interface KameraAnsicht {
  x: number;
  y: number;
  zoom: number;
}

export interface ViewportGroesse {
  breite: number;
  hoehe: number;
}

export interface WeltRechteck {
  links: number;
  rechts: number;
  oben: number;
  unten: number;
}

export interface KachelGeometrie {
  id: string;
  x: number;
  y: number;
  breite: number;
  hoehe: number;
}

export interface ViewportCullingOptionen {
  kamera: KameraAnsicht;
  viewport: ViewportGroesse;
  overscanPx?: number;
  fokusId?: string | null;
  immerSichtbarIds?: Iterable<string> | null;
}

/**
 * Projects the screen viewport (plus screen-pixel overscan) into world coordinates.
 * Returns `null` when camera/viewport inputs are invalid or overscan is `+Infinity` so callers fail open.
 */
export function weltSichtfeld(
  kamera: KameraAnsicht,
  viewport: ViewportGroesse,
  overscanPx: number = STANDARD_OVERSCAN_PX,
): WeltRechteck | null {
  if (
    !Number.isFinite(kamera.x) ||
    !Number.isFinite(kamera.y) ||
    !Number.isFinite(kamera.zoom) ||
    kamera.zoom <= 0 ||
    !Number.isFinite(viewport.breite) ||
    !Number.isFinite(viewport.hoehe) ||
    viewport.breite <= 0 ||
    viewport.hoehe <= 0
  ) {
    return null;
  }

  if (overscanPx === Number.POSITIVE_INFINITY) return null;
  const overscan = Number.isNaN(overscanPx) ? STANDARD_OVERSCAN_PX : Math.max(0, overscanPx);

  return {
    links: (-overscan - kamera.x) / kamera.zoom,
    rechts: (viewport.breite + overscan - kamera.x) / kamera.zoom,
    oben: (-overscan - kamera.y) / kamera.zoom,
    unten: (viewport.hoehe + overscan - kamera.y) / kamera.zoom,
  };
}

/**
 * Returns the subset of tiles intersecting the world viewport in deterministic input order.
 * Focused/pinned tiles and tiles with invalid geometry are always kept; invalid camera/viewport fails open.
 */
export function ermittleSichtbareKacheln<T extends KachelGeometrie>(
  kacheln: readonly T[],
  optionen: ViewportCullingOptionen,
): T[] {
  if (kacheln.length === 0) return [];

  const sichtfeld = weltSichtfeld(optionen.kamera, optionen.viewport, optionen.overscanPx);
  if (!sichtfeld) return [...kacheln];

  const fokusId = optionen.fokusId ?? null;
  const immerSichtbar =
    optionen.immerSichtbarIds == null
      ? null
      : optionen.immerSichtbarIds instanceof Set
        ? (optionen.immerSichtbarIds as ReadonlySet<string>)
        : new Set(optionen.immerSichtbarIds);

  return kacheln.filter((kachel) => {
    if (fokusId !== null && kachel.id === fokusId) return true;
    if (immerSichtbar !== null && immerSichtbar.has(kachel.id)) return true;

    // Fail open on broken tile bounds so unmeasured/corrupt tiles never vanish silently.
    if (
      !Number.isFinite(kachel.x) ||
      !Number.isFinite(kachel.y) ||
      !Number.isFinite(kachel.breite) ||
      !Number.isFinite(kachel.hoehe) ||
      kachel.breite < 0 ||
      kachel.hoehe < 0
    ) {
      return true;
    }

    return (
      kachel.x + kachel.breite >= sichtfeld.links &&
      kachel.x <= sichtfeld.rechts &&
      kachel.y + kachel.hoehe >= sichtfeld.oben &&
      kachel.y <= sichtfeld.unten
    );
  });
}
