import type { SymbolName } from "../design/SymbolBild";
import { leseAppSprache, type AppSprache } from "../einstellungen/appSprache";
import daten from "./ansichten.json";

export type AnsichtId =
  | "dateien"
  | "tafel"
  | "ablage"
  | "heute"
  | "faecher"
  | "lernen"
  | "wiederholen"
  | "eingang"
  | "tutor"
  | "notizen"
  | "gehirn"
  | "rss"
  | "bau"
  | "einstellungen";

/**
 * The places of the header (v0.8.7, A1): six to learn (Tafel since 0.8.11, B3; Schreiben left with
 * NO1, 8. 12.), two in the workshop.
 */
export type OrtId = "heute" | "tutor" | "gehirn" | "faecher" | "dateien" | "tafel" | "wiederholen" | "bau" | "einstellungen";

export interface Ort {
  id: OrtId;
  titel: string;
  titelEn?: string;
  /** Only the workshop places show one, as in the design; the word carries the meaning. */
  symbol?: SymbolName;
  /** Shown next to the place; the real binding lives in `tastatur.ts`. */
  kuerzel?: string;
  /** The view a click on the place opens. */
  ansicht: AnsichtId;
  bereich: "lernen" | "werkstatt";
}

export const ORTE: readonly Ort[] = daten.orte as Ort[];

/** Views still built but out of the header and the row; reachable from views or by link. */
const VERSTECKT: readonly { id: AnsichtId; titel: string; titelEn?: string; ort: OrtId }[] =
  daten.versteckt as { id: AnsichtId; titel: string; titelEn?: string; ort: OrtId }[];

/** Every view with its name (feedback lists, links in "Was ist neu"). */
export const ANSICHTEN: readonly { id: AnsichtId; titel: string; titelEn?: string }[] = [
  ...ORTE.map((o) => ({ id: o.ansicht, titel: o.titel, titelEn: o.titelEn })),
  // A place of its own since 8. 12. (NO1): a sign at the top right, no longer a row under Cortex.
  ...(daten.extra as { id: AnsichtId; titel: string; titelEn?: string }[]),
  ...VERSTECKT.map(({ id, titel, titelEn }) => ({ id, titel, titelEn })),
];

export function istAnsicht(wert: string | null): wert is AnsichtId {
  return ANSICHTEN.some((a) => a.id === wert);
}

/** The place a view belongs to, so the header can mark it. */
export function ortVon(ansicht: AnsichtId): OrtId {
  const versteckt = VERSTECKT.find((a) => a.id === ansicht);
  if (versteckt) return versteckt.ort;
  return ansicht as OrtId;
}

/** The name of a view, for the label of the main area. */
export function titelVon(ansicht: AnsichtId, sprache: AppSprache = leseAppSprache()): string {
  const eintrag = ANSICHTEN.find((a) => a.id === ansicht);
  if (!eintrag) return "";
  return sprache === "en" ? eintrag.titelEn ?? eintrag.titel : eintrag.titel;
}
