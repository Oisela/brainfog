import { lies, schreib } from "../einstellungen/speicher";

const A4_STANDARD_KEY = "lern.notizen.a4Standard";

/** Whether Markdown files and notes open in centered A4 page layout by default (#2442). */
export function a4StandardLesen(): boolean {
  return lies(A4_STANDARD_KEY) === "1";
}

export function a4StandardSetzen(an: boolean): void {
  schreib(A4_STANDARD_KEY, an ? "1" : "0");
}

const MD_ZOOM_KEY = "lern.notizen.mdZoom";
export const MD_ZOOM_MIN = 60;
export const MD_ZOOM_MAX = 200;
export const MD_ZOOM_SCHRITT = 10;
export const MD_ZOOM_STANDARD = 100;

/** Clamps a Markdown zoom percentage to `[MD_ZOOM_MIN, MD_ZOOM_MAX]`. */
export function mdZoomKlemmen(wert: number): number {
  if (!Number.isFinite(wert)) return MD_ZOOM_STANDARD;
  return Math.min(MD_ZOOM_MAX, Math.max(MD_ZOOM_MIN, Math.round(wert)));
}

/** Reads the persisted Markdown editor zoom level in percent (#2597). */
export function mdZoomLesen(): number {
  const roh = lies(MD_ZOOM_KEY);
  if (roh === null) return MD_ZOOM_STANDARD;
  return mdZoomKlemmen(Number(roh));
}

export function mdZoomSetzen(zoom: number): void {
  schreib(MD_ZOOM_KEY, String(mdZoomKlemmen(zoom)));
}

