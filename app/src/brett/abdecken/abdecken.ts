import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { EINHEIT, type Kiste } from "../geometrie";

/** Non-content board elements (frames, groups, arrows, strokes) stay visible in cover mode. */
const STRUKTUR_ARTEN = new Set<string>(["kasten", "gruppe", "pfeil", "strich"]);

const BEZEICHNUNGEN: Record<string, string> = {
  text: "Text",
  formel: "Formel",
  zeile: "Rechenzeile",
  rechnung: "Rechnung",
  graph: "Graph",
  tabelle: "Tabelle",
  dreid: "3D-Modell",
  bild: "Bild",
  ausschnitt: "Ausschnitt",
  frage: "Frage",
  notiz: "Notiz",
  pdf: "PDF",
  web: "Webseite",
  tafel: "Tafel",
  applet: "Applet",
  lektion: "Lektion",
  brett: "Whiteboard",
  loesungsblatt: "Lösungsblatt",
  pfad: "Skizze",
};

/** Whether a board element is a content tile that cover mode hides (excludes headings and frames). */
export function istAbdeckbar(el: BrettLiegend): boolean {
  if (STRUKTUR_ARTEN.has(el.art)) return false;
  if (el.art === "text" && el.groesse === "gross") return false;
  return true;
}

/** All coverable content tiles in board order. */
export function abdeckbareElemente(elemente: readonly BrettLiegend[]): BrettLiegend[] {
  return elemente.filter(istAbdeckbar);
}

/** Short German label for a tile art, used in tooltips and accessible cover names. */
export function kachelBezeichnung(el: BrettLiegend): string {
  return BEZEICHNUNGEN[el.art] ?? "Kachel";
}

/** Counts revealed tiles among currently coverable elements. */
export function zaehleAufgedeckt(
  elemente: readonly BrettLiegend[],
  aufgedeckt: ReadonlySet<string>,
): { aufgedeckt: number; gesamt: number } {
  const kacheln = abdeckbareElemente(elemente);
  let anzahl = 0;
  for (const el of kacheln) {
    if (aufgedeckt.has(el.id)) anzahl++;
  }
  return { aufgedeckt: anzahl, gesamt: kacheln.length };
}

/** Self-assessment outcome for a revealed tile in cover mode (#2651). */
export type SelbstBewertung = "gewusst" | "nochmal";

/** Counts self-assessments among currently coverable elements. */
export function zaehleBewertungen(
  elemente: readonly BrettLiegend[],
  bewertungen: ReadonlyMap<string, SelbstBewertung>,
): { gewusst: number; nochmal: number } {
  const kacheln = abdeckbareElemente(elemente);
  let gewusst = 0;
  let nochmal = 0;
  for (const el of kacheln) {
    const wert = bewertungen.get(el.id);
    if (wert === "gewusst") gewusst++;
    else if (wert === "nochmal") nochmal++;
  }
  return { gewusst, nochmal };
}

/**
 * Re-covers only tiles marked "nochmal" and clears their ratings for the repeat round,
 * while keeping "gewusst" (and unmarked) revealed tiles open.
 */
export function wiederholeNochmal(
  aufgedeckt: ReadonlySet<string>,
  bewertungen: ReadonlyMap<string, SelbstBewertung>,
): { aufgedeckt: Set<string>; bewertungen: Map<string, SelbstBewertung> } {
  const neuAufgedeckt = new Set(aufgedeckt);
  const neuBewertungen = new Map(bewertungen);
  for (const [id, wert] of bewertungen) {
    if (wert === "nochmal") {
      neuAufgedeckt.delete(id);
      neuBewertungen.delete(id);
    }
  }
  return { aufgedeckt: neuAufgedeckt, bewertungen: neuBewertungen };
}

/**
 * World-pixel box for a tile's cover: prefers the measured box when non-empty and falls back
 * to board coordinates before layout or in headless tests.
 */
export function abdeckBox(el: BrettLiegend, gemessen?: Kiste): Kiste {
  if (gemessen && gemessen.b > 0 && gemessen.h > 0) return gemessen;
  const x = "x" in el && typeof el.x === "number" ? el.x * EINHEIT : 0;
  const y = "y" in el && typeof el.y === "number" ? el.y * EINHEIT : 0;
  const b = "b" in el && typeof el.b === "number" && el.b > 0 ? el.b * EINHEIT : 24 * EINHEIT;
  const h = "h" in el && typeof el.h === "number" && el.h > 0 ? el.h * EINHEIT : 8 * EINHEIT;
  return { x, y, b, h };
}
