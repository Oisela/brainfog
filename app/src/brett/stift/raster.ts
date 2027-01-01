import { lies, schreib } from "../../einstellungen/speicher";

/** Available switchable writing-sheet paper grids. */
export type SeitenRaster = "kariert" | "liniert" | "punktiert" | "blanko";

export const SEITEN_RASTER: readonly { id: SeitenRaster; label: string; labelEn: string }[] = [
  { id: "kariert", label: "Kariert", labelEn: "Grid" },
  { id: "liniert", label: "Liniert", labelEn: "Lined" },
  { id: "punktiert", label: "Punktiert", labelEn: "Dotted" },
  { id: "blanko", label: "Blanko", labelEn: "Blank" },
];

export const STANDARD_RASTER: SeitenRaster = "kariert";
/** Default grid spacing (~5 mm on an A4 sheet of 794 logical px width). */
export const RASTER_ABSTAND_PX = 24;
export const RASTER_KEY_PREFIX = "brainfog.brett.raster.";

const MIN_CANVAS_DPR = 1;
const MAX_CANVAS_DPR = 4;

export interface RasterStil {
  hintergrund: string;
  linie: string;
  punkt: string;
  abstand: number;
  dpr: number;
}

const STANDARD_RASTER_STIL: RasterStil = {
  hintergrund: "#fbfcfc",
  linie: "#cdd1d5",
  punkt: "#5c636e",
  abstand: RASTER_ABSTAND_PX,
  dpr: 1,
};

export function istSeitenRaster(wert: unknown): wert is SeitenRaster {
  return wert === "kariert" || wert === "liniert" || wert === "punktiert" || wert === "blanko";
}

export function leseSeitenRaster(blattId: string, standard: SeitenRaster = STANDARD_RASTER): SeitenRaster {
  if (!blattId) return standard;
  const wert = lies(`${RASTER_KEY_PREFIX}${blattId}`);
  return istSeitenRaster(wert) ? wert : standard;
}

export function schreibeSeitenRaster(blattId: string, raster: SeitenRaster): void {
  if (!blattId) return;
  schreib(`${RASTER_KEY_PREFIX}${blattId}`, raster);
}

/**
 * Computes the effective backing-store scale for a canvas from device pixel ratio and viewport
 * zoom, clamped to [1, 4] so HiDPI/zoomed sheets stay crisp without exceeding GPU memory limits.
 */
export function berechneCanvasDpr(dpr?: number, zoom = 1): number {
  const rohDpr =
    dpr ?? (typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1);
  const rohZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (!Number.isFinite(rohDpr) || rohDpr <= 0) return MIN_CANVAS_DPR;
  return Math.min(MAX_CANVAS_DPR, Math.max(MIN_CANVAS_DPR, Math.round(rohDpr * rohZoom * 4) / 4));
}

/**
 * Resizes a canvas backing store for crisp HiDPI rendering and maps its 2D context transform into
 * logical CSS pixel coordinates (or an explicit logical coordinate box when provided).
 */
export function skaliereCanvasHiDpi(
  canvas: HTMLCanvasElement,
  cssBreite: number,
  cssHoehe: number,
  dpr?: number,
  zoom = 1,
  logischeBreite = cssBreite,
  logischeHoehe = cssHoehe,
): number {
  const skala = berechneCanvasDpr(dpr, zoom);
  const w = Math.max(1, Math.round(Math.max(1, cssBreite) * skala));
  const h = Math.max(1, Math.round(Math.max(1, cssHoehe) * skala));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const sx = logischeBreite > 0 ? w / logischeBreite : skala;
    const sy = logischeHoehe > 0 ? h / logischeHoehe : skala;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
  }
  return skala;
}

/** Snaps a logical coordinate to the center of the nearest physical pixel for razor-sharp 1-px hairlines. */
function schnappeHalbpixel(wert: number, dpr: number): number {
  const f = dpr > 0 ? dpr : 1;
  return (Math.round(wert * f) + 0.5) / f;
}

/**
 * Draws the selected paper grid (`kariert`, `liniert`, `punktiert`, `blanko`) in logical page
 * coordinates with physical-pixel alignment so lines and dots stay sharp at every DPR and zoom.
 */
export function zeichneSeitenRaster(
  ctx: CanvasRenderingContext2D,
  breite: number,
  hoehe: number,
  raster: SeitenRaster,
  optionen?: Partial<RasterStil>,
): void {
  const stil: RasterStil = { ...STANDARD_RASTER_STIL, ...optionen };
  const abstand = Math.max(8, stil.abstand);
  const dpr = Math.max(1, stil.dpr);

  if (stil.hintergrund !== "transparent") {
    ctx.fillStyle = stil.hintergrund;
    ctx.fillRect(0, 0, breite, hoehe);
  }
  if (raster === "blanko") return;

  if (raster === "punktiert") {
    ctx.fillStyle = stil.punkt;
    const groesse = Math.max(1.2, Math.round(1.4 * dpr) / dpr);
    const halb = groesse / 2;
    for (let y = abstand; y < hoehe; y += abstand) {
      const py = Math.round(y * dpr) / dpr - halb;
      for (let x = abstand; x < breite; x += abstand) {
        const px = Math.round(x * dpr) / dpr - halb;
        ctx.fillRect(px, py, groesse, groesse);
      }
    }
    return;
  }

  ctx.beginPath();
  ctx.strokeStyle = stil.linie;
  ctx.lineWidth = 1 / dpr;

  if (raster === "kariert") {
    for (let x = abstand; x < breite; x += abstand) {
      const px = schnappeHalbpixel(x, dpr);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, hoehe);
    }
  }
  for (let y = abstand; y < hoehe; y += abstand) {
    const py = schnappeHalbpixel(y, dpr);
    ctx.moveTo(0, py);
    ctx.lineTo(breite, py);
  }
  ctx.stroke();
}
