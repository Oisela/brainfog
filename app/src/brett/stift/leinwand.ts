import { freigebenCanvas } from "../../bild/speicher";
import { leseAppSprache, uebersetze } from "../../einstellungen/appSprache";
import { AUSWAHL_PADDING, auswahlBounds, type StrichBox } from "./auswahl";
import { pressureWidth } from "./eingabe";
import { hasVariablePressure } from "./glaettung";
import { RASTER_ABSTAND_PX, skaliereCanvasHiDpi, zeichneSeitenRaster, type SeitenRaster } from "./raster";
import { type SchreibSeite, type SchreibStrich, type SchreibblattDaten } from "./seiten";
import { TEXTMARKER_DECKKRAFT, loeseStrichFarbe, type StiftFarbPalette } from "./werkzeug";

/** Canonical logical A4 page coordinates (96 DPI A4: 210 × 297 mm), matching `loesungsblatt-pdf.tsx`. */
export const SEITE_BREITE = 794;
export const SEITE_HOEHE = Math.round((SEITE_BREITE * 297) / 210); // 1123
/** Default HiDPI export multiplier (2× -> 1588 × 2246 px, matching A4 PDF resolution). */
export const EXPORT_SKALA = 2;
/** Default margin around the written area for cropped exports, in page units. */
export const EXPORT_RAND = 24;
const EXPORT_JPEG_QUALITAET = 0.92;
const EXPORT_TINTE = "#1a1d23";

export interface BasisEbeneOptionen {
  cssBreite: number;
  cssHoehe: number;
  raster: SeitenRaster;
  striche: readonly SchreibStrich[];
  dpr?: number;
  zoom?: number;
  hintergrund?: string;
  rasterFarbe?: string;
  punktFarbe?: string;
  tinteFarbe?: string;
  farbPalette?: StiftFarbPalette;
  abstand?: number;
}

export interface ExportOptionen {
  breite?: number;
  hoehe?: number;
  skala?: number;
  format?: "png" | "jpeg";
  qualitaet?: number;
  ohnePrefix?: boolean;
  /** Crops to the written area plus this margin in page units; omitted = whole page. */
  zuschnittRand?: number;
  hintergrund?: string;
  rasterFarbe?: string;
  punktFarbe?: string;
}

/**
 * Draws one stroke onto a 2D canvas using C1-continuous midpoint quadratic Bézier smoothing,
 * variable stylus pressure width when present, and single-pass translucency for highlighter strokes.
 */
export function zeichneStrichAufCanvas(
  ctx: CanvasRenderingContext2D,
  strich: Pick<SchreibStrich, "punkte" | "zeigerArt" | "farbe" | "basisBreite" | "art" | "eckig">,
  tinteFarbe = EXPORT_TINTE,
  farbPalette?: StiftFarbPalette,
): void {
  const pts = strich.punkte;
  const n = pts.length;
  if (n === 0) return;

  const istMarker = strich.art === "marker";
  const farbe = loeseStrichFarbe(
    strich.farbe,
    strich.art,
    farbPalette ?? { ink: tinteFarbe },
    !farbPalette && tinteFarbe === EXPORT_TINTE,
  );
  if (istMarker) {
    ctx.save();
    ctx.globalAlpha = TEXTMARKER_DECKKRAFT;
  }
  ctx.strokeStyle = farbe;
  ctx.fillStyle = farbe;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  try {
    if (n === 1) {
      const w = istMarker ? strich.basisBreite : pressureWidth(pts[0].pressure, strich.zeigerArt, strich.basisBreite);
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, w / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Highlighter draws in a single path so translucent round caps never overlap into dark joints.
    if (!istMarker && hasVariablePressure(pts, strich.zeigerArt)) {
      const seg = (w: number, draw: () => void) => {
        ctx.lineWidth = w;
        ctx.beginPath();
        draw();
        ctx.stroke();
      };
      const w = (p: number) => pressureWidth(p, strich.zeigerArt, strich.basisBreite);
      if (n === 2) {
        seg(w((pts[0].pressure + pts[1].pressure) / 2), () => {
          ctx.moveTo(pts[0].x, pts[0].y);
          ctx.lineTo(pts[1].x, pts[1].y);
        });
        return;
      }
      let prevMx = (pts[0].x + pts[1].x) / 2;
      let prevMy = (pts[0].y + pts[1].y) / 2;
      seg(w((pts[0].pressure + pts[1].pressure) / 2), () => {
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(prevMx, prevMy);
      });
      for (let i = 1; i < n - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        seg(w(pts[i].pressure), () => {
          ctx.moveTo(prevMx, prevMy);
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        });
        prevMx = mx;
        prevMy = my;
      }
      seg(w((pts[n - 2].pressure + pts[n - 1].pressure) / 2), () => {
        ctx.moveTo(prevMx, prevMy);
        ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
      });
      return;
    }

    // Uniform-width path: one single stroke call keeps hundreds of strokes fast and marker alpha uniform.
    ctx.lineWidth = strich.basisBreite;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (strich.eckig) {
      for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
    } else if (n === 2) {
      ctx.lineTo(pts[1].x, pts[1].y);
    } else if (n === 3) {
      ctx.quadraticCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y);
    } else {
      ctx.lineTo((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      for (let i = 1; i < n - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
    }
    ctx.stroke();
  } finally {
    if (istMarker) ctx.restore();
  }
}

/**
 * Layer 1 (static base canvas): renders the HiDPI grid and all committed strokes.
 * Called only on commit, undo, redo, erase, grid change, page switch, or resize/zoom.
 */
export function zeichneBasisEbene(canvas: HTMLCanvasElement, opt: BasisEbeneOptionen): number {
  const skala = skaliereCanvasHiDpi(
    canvas,
    opt.cssBreite,
    opt.cssHoehe,
    opt.dpr,
    opt.zoom ?? 1,
    SEITE_BREITE,
    SEITE_HOEHE,
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) return skala;
  const effDpr = Math.max(1, canvas.width / SEITE_BREITE);
  zeichneSeitenRaster(ctx, SEITE_BREITE, SEITE_HOEHE, opt.raster, {
    hintergrund: opt.hintergrund ?? "#fbfcfc",
    linie: opt.rasterFarbe ?? "#cdd1d5",
    punkt: opt.punktFarbe ?? "#5c636e",
    abstand: opt.abstand ?? RASTER_ABSTAND_PX,
    dpr: effDpr,
  });
  const tinte = opt.tinteFarbe ?? EXPORT_TINTE;
  for (const s of opt.striche) zeichneStrichAufCanvas(ctx, s, tinte, opt.farbPalette);
  return skala;
}

/** Clears Layer 2 (live overlay canvas) without touching the static base layer. */
export function leereLiveEbene(
  canvas: HTMLCanvasElement,
  cssBreite: number,
  cssHoehe: number,
  dpr?: number,
  zoom = 1,
): void {
  skaliereCanvasHiDpi(canvas, cssBreite, cssHoehe, dpr, zoom, SEITE_BREITE, SEITE_HOEHE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, SEITE_BREITE, SEITE_HOEHE);
}

/**
 * Layer 2 (live overlay canvas): clears the transparent overlay and renders ONLY the currently
 * drawn active stroke for smooth 60–120 fps stylus input.
 */
export function zeichneLiveEbene(
  canvas: HTMLCanvasElement,
  aktivStrich: SchreibStrich | null,
  cssBreite: number,
  cssHoehe: number,
  dpr?: number,
  zoom = 1,
  tinteFarbe = EXPORT_TINTE,
  farbPalette?: StiftFarbPalette,
): void {
  skaliereCanvasHiDpi(canvas, cssBreite, cssHoehe, dpr, zoom, SEITE_BREITE, SEITE_HOEHE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, SEITE_BREITE, SEITE_HOEHE);
  if (aktivStrich) zeichneStrichAufCanvas(ctx, aktivStrich, tinteFarbe, farbPalette);
}

export interface AuswahlOverlayOptionen {
  rahmen?: StrichBox | null;
  auswahlBox?: StrichBox | null;
  vorschauStriche?: readonly SchreibStrich[];
  dx?: number;
  dy?: number;
  tinteFarbe?: string;
  farbPalette?: StiftFarbPalette;
  akzentFarbe?: string;
}

const AUSWAHL_AKZENT = "#4a5d4e";
const ECKGRIFF_PX = 6;

/**
 * Renders selection overlays onto Layer 2 (live overlay canvas): optional dragged stroke preview,
 * dashed selection bounding box with corner handles, and active marquee rectangle.
 */
export function zeichneAuswahlEbene(
  canvas: HTMLCanvasElement,
  opt: AuswahlOverlayOptionen,
  cssBreite: number,
  cssHoehe: number,
  dpr?: number,
  zoom = 1,
): void {
  skaliereCanvasHiDpi(canvas, cssBreite, cssHoehe, dpr, zoom, SEITE_BREITE, SEITE_HOEHE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, SEITE_BREITE, SEITE_HOEHE);

  const dx = opt.dx ?? 0;
  const dy = opt.dy ?? 0;
  const akzent = opt.akzentFarbe ?? AUSWAHL_AKZENT;

  if (opt.vorschauStriche && opt.vorschauStriche.length > 0) {
    ctx.save();
    ctx.translate(dx, dy);
    const tinte = opt.tinteFarbe ?? EXPORT_TINTE;
    for (const s of opt.vorschauStriche) zeichneStrichAufCanvas(ctx, s, tinte, opt.farbPalette);
    ctx.restore();
  }

  if (opt.auswahlBox) {
    const x = opt.auswahlBox.minX + dx - AUSWAHL_PADDING;
    const y = opt.auswahlBox.minY + dy - AUSWAHL_PADDING;
    const w = opt.auswahlBox.maxX - opt.auswahlBox.minX + AUSWAHL_PADDING * 2;
    const h = opt.auswahlBox.maxY - opt.auswahlBox.minY + AUSWAHL_PADDING * 2;
    ctx.save();
    ctx.fillStyle = akzent;
    ctx.globalAlpha = 0.06;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = akzent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    const half = ECKGRIFF_PX / 2;
    for (const [cx, cy] of [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ]) {
      ctx.fillStyle = "#fbfcfc";
      ctx.fillRect(cx - half, cy - half, ECKGRIFF_PX, ECKGRIFF_PX);
      ctx.strokeRect(cx - half, cy - half, ECKGRIFF_PX, ECKGRIFF_PX);
    }
    ctx.restore();
  }

  if (opt.rahmen) {
    const x = opt.rahmen.minX;
    const y = opt.rahmen.minY;
    const w = opt.rahmen.maxX - opt.rahmen.minX;
    const h = opt.rahmen.maxY - opt.rahmen.minY;
    ctx.save();
    ctx.fillStyle = akzent;
    ctx.globalAlpha = 0.08;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = akzent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

/** Written area plus `rand`, in whole page units and clamped to the page; the whole page if nothing is visible. */
export function inhaltsBox(striche: readonly SchreibStrich[], rand: number): StrichBox {
  // Full pen pressure draws up to twice the base width.
  const breit = striche.map((s) => ({ ...s, basisBreite: s.basisBreite * 2 }));
  const box = auswahlBounds(breit, new Set(striche.map((s) => s.id)));
  const ganz = { minX: 0, minY: 0, maxX: SEITE_BREITE, maxY: SEITE_HOEHE };
  if (!box || box.maxX <= 0 || box.maxY <= 0 || box.minX >= SEITE_BREITE || box.minY >= SEITE_HOEHE) return ganz;
  const r = Math.max(0, rand);
  return {
    minX: Math.max(0, Math.floor(box.minX - r)),
    minY: Math.max(0, Math.floor(box.minY - r)),
    maxX: Math.min(SEITE_BREITE, Math.ceil(box.maxX + r)),
    maxY: Math.min(SEITE_HOEHE, Math.ceil(box.maxY + r)),
  };
}

/**
 * Renders one writing page onto a crisp HiDPI offscreen canvas including its selected paper grid
 * and all committed strokes, optionally cropped to the written area (`zuschnittRand`).
 */
export function exportiereSeiteAlsCanvas(
  seite: SchreibSeite,
  raster: SeitenRaster,
  optionen?: ExportOptionen,
): HTMLCanvasElement {
  const breite = optionen?.breite ?? SEITE_BREITE;
  const hoehe = optionen?.hoehe ?? SEITE_HOEHE;
  const skala = Math.max(1, optionen?.skala ?? EXPORT_SKALA);
  const canvas = document.createElement("canvas");
  try {
    const sx = Math.round(breite * skala) / SEITE_BREITE;
    const sy = Math.round(hoehe * skala) / SEITE_HOEHE;
    const rand = optionen?.zuschnittRand;
    const box = inhaltsBox(rand === undefined ? [] : seite.striche, rand ?? 0);
    canvas.width = Math.round((box.maxX - box.minX) * sx);
    canvas.height = Math.round((box.maxY - box.minY) * sy);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error(
        uebersetze(
          leseAppSprache(),
          "Export fehlgeschlagen: Canvas-Kontext nicht verfügbar.",
          "Export failed: canvas context unavailable.",
        ),
      );
    }
    ctx.setTransform(sx, 0, 0, sy, 0 - box.minX * sx, 0 - box.minY * sy);
    zeichneSeitenRaster(ctx, SEITE_BREITE, SEITE_HOEHE, raster, {
      hintergrund: optionen?.hintergrund ?? "#fbfcfc",
      linie: optionen?.rasterFarbe ?? "#cdd1d5",
      punkt: optionen?.punktFarbe ?? "#5c636e",
      abstand: RASTER_ABSTAND_PX,
      dpr: sx,
    });
    for (const s of seite.striche) zeichneStrichAufCanvas(ctx, s, EXPORT_TINTE);
    return canvas;
  } catch (err) {
    freigebenCanvas(canvas);
    throw err;
  }
}

/** Exports one writing page as a HiDPI PNG or JPEG data URL (or raw base64 when `ohnePrefix` is set). */
export function exportiereSeiteAlsDataUrl(
  seite: SchreibSeite,
  raster: SeitenRaster,
  optionen?: ExportOptionen,
): string {
  const format = optionen?.format ?? "png";
  const mime = format === "jpeg" ? "image/jpeg" : "image/png";
  const canvas = exportiereSeiteAlsCanvas(seite, raster, optionen);
  try {
    const url =
      format === "jpeg"
        ? canvas.toDataURL(mime, optionen?.qualitaet ?? EXPORT_JPEG_QUALITAET)
        : canvas.toDataURL(mime);
    return optionen?.ohnePrefix ? url.replace(/^data:image\/(?:png|jpeg);base64,/, "") : url;
  } finally {
    freigebenCanvas(canvas);
  }
}

/** Exports all pages (or only non-empty pages when `nurMitStrichen` is set) as HiDPI PNG/JPEG images. */
export function exportiereSeitenAlsBilder(
  daten: SchreibblattDaten,
  optionen?: ExportOptionen & { nurMitStrichen?: boolean },
): string[] {
  const zielSeiten = optionen?.nurMitStrichen
    ? daten.seiten.filter((s) => s.striche.length > 0)
    : daten.seiten;
  return zielSeiten.map((seite) => exportiereSeiteAlsDataUrl(seite, daten.raster, optionen));
}

/** Triggers a clean file download of an exported image data URL in web/WebView environments. */
export function ladeExportHerunter(dataUrl: string, dateiname: string): void {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = dateiname;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
