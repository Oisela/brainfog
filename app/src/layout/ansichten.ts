import type { SymbolName } from "../design/SymbolBild";

export type AnsichtId =
  | "dateien"
  | "tafel"
  | "schreiben"
  | "ablage"
  | "heute"
  | "faecher"
  | "lernen"
  | "wiederholen"
  | "eingang"
  | "tutor"
  | "notizen"
  | "gehirn"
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
  /** Only the workshop places show one, as in the design; the word carries the meaning. */
  symbol?: SymbolName;
  /** Shown next to the place; the real binding lives in `tastatur.ts`. */
  kuerzel?: string;
  /** The view a click on the place opens. */
  ansicht: AnsichtId;
  bereich: "lernen" | "werkstatt";
}

export const ORTE: readonly Ort[] = [
  { id: "heute", titel: "Home", kuerzel: "Strg+1", ansicht: "heute", bereich: "lernen" },
  { id: "tutor", titel: "Tutor", kuerzel: "Strg+2", ansicht: "tutor", bereich: "lernen" },
  { id: "gehirn", titel: "Gehirn", kuerzel: "Strg+3", ansicht: "gehirn", bereich: "lernen" },
  { id: "faecher", titel: "Cortex", kuerzel: "Strg+4", ansicht: "faecher", bereich: "lernen" },
  { id: "dateien", titel: "Dateien", kuerzel: "Strg+5", ansicht: "dateien", bereich: "lernen" },
  // No shortcut: Ctrl+6 would have to go into the app's help skill and the tutor's prompt (crates/) too.
  { id: "tafel", titel: "Tafel", ansicht: "tafel", bereich: "lernen" },
  { id: "bau", titel: "Bau", symbol: "aufgaben", kuerzel: "Strg+9", ansicht: "bau", bereich: "werkstatt" },
  { id: "einstellungen", titel: "Einstellungen", symbol: "einstellungen", kuerzel: "Strg+,", ansicht: "einstellungen", bereich: "werkstatt" },
];

/** Views still built but out of the header and the row; reachable from views or by link. */
const VERSTECKT: readonly { id: AnsichtId; titel: string; ort: OrtId }[] = [
  { id: "eingang", titel: "Eingang", ort: "heute" },
  { id: "lernen", titel: "Lernen", ort: "faecher" },
  { id: "ablage", titel: "Ablage", ort: "dateien" },
  { id: "notizen", titel: "Notizen", ort: "dateien" },
  // Out of the header since 8. 12. (NO1): the coach moves into the Markdown files of Dateien.
  { id: "schreiben", titel: "Schreiben", ort: "dateien" },
];

/** Every view with its name (feedback lists, links in "Was ist neu"). */
export const ANSICHTEN: readonly { id: AnsichtId; titel: string }[] = [
  ...ORTE.map((o) => ({ id: o.ansicht, titel: o.titel })),
  // A place of its own since 8. 12. (NO1): a sign at the top right, no longer a row under Cortex.
  { id: "wiederholen", titel: "Wiederholen" },
  ...VERSTECKT.map(({ id, titel }) => ({ id, titel })),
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
export function titelVon(ansicht: AnsichtId): string {
  return ANSICHTEN.find((a) => a.id === ansicht)?.titel ?? "";
}
