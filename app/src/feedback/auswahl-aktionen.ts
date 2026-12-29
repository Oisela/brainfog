import { lies } from "../einstellungen/speicher";
import type { Rahmen } from "./markierung";

export const MARKER_FARBE_KEY = "lern.pdfMarkerFarbe";

export interface MarkerFarbe {
  name: string;
  hex: string;
}

/** Returns the last-used highlight color from localStorage, falling back to the first palette entry (#2603). */
export function zuletztMarkerFarbe(farben: readonly MarkerFarbe[]): MarkerFarbe {
  const gespeichert = lies(MARKER_FARBE_KEY)?.toLowerCase();
  return farben.find((f) => f.hex.toLowerCase() === gespeichert) ?? farben[0];
}

/**
 * Actions a view (PDF viewer or Markdown editor) offers for the current text selection in the
 * floating selection toolbar. Kept in a WeakMap per DOM root so lazy-loaded editors and multiple
 * open PDFs stay decoupled without importing each other.
 */
export interface AuswahlAktionen {
  /** Highlight colors to offer; omitted when highlighting has no color picker (e.g. Markdown `==…==`). */
  farben?: readonly MarkerFarbe[];
  markiere?: (farbe?: string) => void;
  notiz?: (rahmen: Rahmen, ziel: Element | null) => void;
  /** Opens a Google-Docs-style margin comment anchored to the current text selection. */
  kommentieren?: () => void;
  /** Puts the selected text onto the open whiteboard; only offered while one is open. */
  whiteboard?: () => void;
  /** Pins the selected PDF line or formula above the scrollable pages (0.8.90, FB3387). */
  anpinnen?: (rahmen?: Rahmen, ziel?: Element | null) => void;
  /** Beside the whiteboard (WBB3): ask about exactly this place, or make a lesson of it. */
  tutor?: { name: string; frage: (zusatz?: string) => void; lektion: () => void };
}

const eintraege = new WeakMap<Element, AuswahlAktionen>();

export function registriereAuswahlAktionen(wurzel: Element, aktionen: AuswahlAktionen): () => void {
  eintraege.set(wurzel, aktionen);
  return () => {
    if (eintraege.get(wurzel) === aktionen) eintraege.delete(wurzel);
  };
}

/** Walks up from `el` to find the nearest registered selection actions. */
export function auswahlAktionenFuer(el: Element | null): AuswahlAktionen | null {
  for (let cur = el; cur; cur = cur.parentElement) {
    const a = eintraege.get(cur);
    if (a) return a;
  }
  return null;
}
