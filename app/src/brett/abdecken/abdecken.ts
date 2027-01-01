import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import { EINHEIT, type Kiste } from "../geometrie";

/** Non-content board elements (frames, groups, arrows, strokes) stay visible in cover mode. */
const STRUKTUR_ARTEN = new Set<string>(["kasten", "gruppe", "pfeil", "strich"]);

const BEZEICHNUNGEN: Record<string, readonly [string, string]> = {
  text: ["Text", "Text"],
  formel: ["Formel", "Formula"],
  zeile: ["Rechenzeile", "Calculation line"],
  rechnung: ["Rechnung", "Calculation"],
  graph: ["Graph", "Graph"],
  tabelle: ["Tabelle", "Table"],
  dreid: ["3D-Modell", "3D model"],
  bild: ["Bild", "Image"],
  ausschnitt: ["Ausschnitt", "Excerpt"],
  frage: ["Frage", "Question"],
  notiz: ["Notiz", "Note"],
  pdf: ["PDF", "PDF"],
  web: ["Webseite", "Web page"],
  tafel: ["Tafel", "Board"],
  applet: ["Applet", "Applet"],
  lektion: ["Lektion", "Lesson"],
  brett: ["Whiteboard", "Whiteboard"],
  loesungsblatt: ["Lösungsblatt", "Solution sheet"],
  pfad: ["Skizze", "Sketch"],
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

/** Short localized label for a tile art, used in tooltips and accessible cover names. */
export function kachelBezeichnung(el: BrettLiegend, sprache: AppSprache = leseAppSprache()): string {
  const eintrag = BEZEICHNUNGEN[el.art];
  return eintrag ? uebersetze(sprache, eintrag[0], eintrag[1]) : uebersetze(sprache, "Kachel", "Tile");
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

/** The buttons of an open tile reach this far (world px) below the edge they hang on (abdecken.css). */
const KNOPF_UNTER_KANTE = 15;
/** Top of a tile (world px) that holds its heading, plus the part of the buttons above their edge. */
const KOPF_FREI = 64 + 13;
/** Three symbol buttons side by side (world px). */
const KNOPF_REIHE_MIN = 92;

/**
 * Where the buttons of an open tile hang: on its lower edge, or, when that lies outside the visible part
 * of the board (`sicht`, world px), at the lower end of what is visible of the tile. Never on the heading.
 */
export function knopfLage(k: Kiste, sicht?: Kiste): { left: number; top: number; width: number } {
  const kante = k.y + k.h;
  const links = sicht ? Math.max(k.x, sicht.x) : k.x;
  const rechts = sicht ? Math.min(k.x + k.b, sicht.x + sicht.b) : k.x + k.b;
  if (!sicht || links >= rechts) return { left: k.x, top: kante, width: k.b };
  const width = Math.max(rechts - links, Math.min(k.b, KNOPF_REIHE_MIN));
  return {
    left: Math.min(links, k.x + k.b - width),
    top: Math.min(kante, Math.max(k.y + KOPF_FREI, sicht.y + sicht.h - KNOPF_UNTER_KANTE)),
    width,
  };
}
