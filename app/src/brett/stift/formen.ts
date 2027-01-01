import type { StiftPunkt } from "./eingabe";
import { WINKEL_SNAP_GRAD, rasteGeradeAufWinkel } from "./glaettung";

export type FormWerkzeug = "pfeil" | "rechteck" | "ellipse";

export const FORM_WERKZEUGE: readonly { id: FormWerkzeug; label: string; labelEn: string; titel: string; titelEn: string }[] = [
  { id: "pfeil", label: "Pfeil", labelEn: "Arrow", titel: "Kraft-/Vektorpfeil ziehen (Shift: 15°-Raster)", titelEn: "Draw force/vector arrow (Shift: 15° snap)" },
  { id: "rechteck", label: "Rechteck", labelEn: "Rectangle", titel: "Rechteck ziehen (Shift: Quadrat)", titelEn: "Draw rectangle (Shift: square)" },
  { id: "ellipse", label: "Kreis", labelEn: "Circle", titel: "Kreis oder Ellipse ziehen (Shift: Kreis)", titelEn: "Draw circle or ellipse (Shift: circle)" },
];

export const FORM_ELLIPSE_SEGMENTE = 64;

const PFEIL_SPITZE_WINKEL = Math.PI / 6;
const r1 = (n: number) => Math.round(n * 10) / 10 + 0;

export function istFormWerkzeug(v: unknown): v is FormWerkzeug {
  return v === "pfeil" || v === "rechteck" || v === "ellipse";
}

export interface FormOptionen {
  shift?: boolean;
  snapGrad?: number;
  basisBreite?: number;
}

/** Applies Shift constraints: 15° angle snap for arrows, equal side lengths (square/circle) for boxes. */
export function normiereFormEndpunkt(
  start: Pick<StiftPunkt, "x" | "y">,
  ende: Pick<StiftPunkt, "x" | "y">,
  form: FormWerkzeug,
  shift = false,
  snapGrad = WINKEL_SNAP_GRAD,
): StiftPunkt {
  if (shift && form === "pfeil") {
    const roh: StiftPunkt = { x: ende.x, y: ende.y, pressure: 0.5 };
    return snapGrad > 0 ? rasteGeradeAufWinkel(start, roh, snapGrad) : roh;
  }
  if (shift) {
    const dx = ende.x - start.x;
    const dy = ende.y - start.y;
    const seite = Math.max(Math.abs(dx), Math.abs(dy));
    return {
      x: r1(start.x + (dx >= 0 ? seite : -seite)),
      y: r1(start.y + (dy >= 0 ? seite : -seite)),
      pressure: 0.5,
    };
  }
  return { x: r1(ende.x), y: r1(ende.y), pressure: 0.5 };
}

/**
 * Generates uniform-pressure polyline points (in logical page coordinates) for physics sketch
 * shapes so they behave as regular strokes in selection, eraser, undo/redo, autosave, and export.
 */
export function erstelleFormPunkte(
  form: FormWerkzeug,
  start: Pick<StiftPunkt, "x" | "y">,
  ende: Pick<StiftPunkt, "x" | "y">,
  opt?: FormOptionen,
): StiftPunkt[] {
  const s: StiftPunkt = { x: r1(start.x), y: r1(start.y), pressure: 0.5 };
  const z = normiereFormEndpunkt(s, ende, form, opt?.shift ?? false, opt?.snapGrad ?? WINKEL_SNAP_GRAD);

  if (form === "pfeil") {
    const dx = z.x - s.x;
    const dy = z.y - s.y;
    const laenge = Math.hypot(dx, dy);
    if (laenge < 1) return [s];
    const basisBreite = opt?.basisBreite ?? 2;
    const kopfLaenge = Math.min(laenge * 0.45, Math.max(10, basisBreite * 5 + 4));
    const rueckWinkel = Math.atan2(dy, dx) + Math.PI;
    const links: StiftPunkt = {
      x: r1(z.x + Math.cos(rueckWinkel + PFEIL_SPITZE_WINKEL) * kopfLaenge),
      y: r1(z.y + Math.sin(rueckWinkel + PFEIL_SPITZE_WINKEL) * kopfLaenge),
      pressure: 0.5,
    };
    const rechts: StiftPunkt = {
      x: r1(z.x + Math.cos(rueckWinkel - PFEIL_SPITZE_WINKEL) * kopfLaenge),
      y: r1(z.y + Math.sin(rueckWinkel - PFEIL_SPITZE_WINKEL) * kopfLaenge),
      pressure: 0.5,
    };
    return [s, z, links, z, rechts];
  }

  if (form === "rechteck") {
    const minX = Math.min(s.x, z.x);
    const maxX = Math.max(s.x, z.x);
    const minY = Math.min(s.y, z.y);
    const maxY = Math.max(s.y, z.y);
    if (maxX - minX < 0.5 && maxY - minY < 0.5) return [s];
    return [
      { x: minX, y: minY, pressure: 0.5 },
      { x: maxX, y: minY, pressure: 0.5 },
      { x: maxX, y: maxY, pressure: 0.5 },
      { x: minX, y: maxY, pressure: 0.5 },
      { x: minX, y: minY, pressure: 0.5 },
    ];
  }

  const rx = Math.abs(z.x - s.x) / 2;
  const ry = Math.abs(z.y - s.y) / 2;
  if (Math.hypot(rx, ry) < 0.5) return [s];
  const cx = (s.x + z.x) / 2;
  const cy = (s.y + z.y) / 2;
  const punkte: StiftPunkt[] = [];
  for (let i = 0; i < FORM_ELLIPSE_SEGMENTE; i++) {
    const winkel = (i / FORM_ELLIPSE_SEGMENTE) * Math.PI * 2;
    punkte.push({
      x: r1(cx + Math.cos(winkel) * rx),
      y: r1(cy + Math.sin(winkel) * ry),
      pressure: 0.5,
    });
  }
  punkte.push({ ...punkte[0] });
  return punkte;
}
