import { invoke } from "@tauri-apps/api/core";
import type { SchreibZaehlung } from "../../../typen/SchreibZaehlung";
import type { SchreibMarke } from "../../../typen/SchreibMarke";

export type { SchreibZaehlung };

/** Words of the text, also without the references section; counted in the core (0.8.30, K1). */
export function schreibenZaehlen(text: string): Promise<SchreibZaehlung> {
  return invoke<SchreibZaehlung>("schreiben_zaehlen", { text });
}

export type { SchreibMarke };

/** The marks of the page, computed in the core (word list and fixed rules), and whether a word list was found. */
export interface SchreibMarken {
  marken: SchreibMarke[];
  wortliste: boolean;
  /** A list file that was there but could not be loaded, with the reason. */
  fehler: string | null;
}

/** `cursor`: the word being written is not judged or marked; `null` checks everything (confirming). */
export function schreibenMarken(text: string, cursor: number | null, idle: boolean, ss: boolean): Promise<SchreibMarken> {
  return invoke<SchreibMarken>("schreiben_marken", { text, cursor, idle, ss });
}

/** The mark the jump key selects, seen from `von`; `nochmal`: the key again without typing. */
export function schreibenSprung(marken: SchreibMarke[], von: number, nochmal: boolean): Promise<SchreibMarke | null> {
  return invoke<SchreibMarke | null>("schreiben_sprung", { marken, von, nochmal });
}
