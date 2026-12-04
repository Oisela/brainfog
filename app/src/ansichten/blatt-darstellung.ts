import type { BlattTeil, TeilStand } from "../api";
import type { UebungStand } from "../../../typen/UebungStand";
import { datumText } from "./faecher-darstellung";

const STAND_WORT: Record<TeilStand, string> = {
  allein: "allein",
  hilfe: "mit Hilfe",
  offen: "offen",
};

export function standWort(s: TeilStand): string {
  return STAND_WORT[s];
}

const UEBUNG_WORT: Record<UebungStand, string> = {
  offen: "offen",
  gerechnet: "gerechnet",
  uebersprungen: "erklären übersprungen",
  gezeigt: "gezeigt",
  erklaert: "erklärt",
};

export function uebungWort(s: UebungStand): string {
  return UEBUNG_WORT[s];
}

/** The parts of a sheet under their task: "1a", "1b", "2" become 1 (a, b) and 2. Only for the
 *  boxes; a number without a leading digit stays a task of its own. */
export function nachAufgabe(teile: readonly BlattTeil[]): { aufgabe: string; teile: { teil: BlattTeil; zeichen: string }[] }[] {
  const gruppen: { aufgabe: string; teile: { teil: BlattTeil; zeichen: string }[] }[] = [];
  for (const teil of teile) {
    const m = /^\s*(\d+)\W*(.*?)\W*$/.exec(teil.nr);
    const aufgabe = m ? m[1] : teil.nr;
    const zeichen = m ? m[2] || aufgabe : teil.nr;
    const letzte = gruppen[gruppen.length - 1];
    if (letzte?.aufgabe === aufgabe) letzte.teile.push({ teil, zeichen });
    else gruppen.push({ aufgabe, teile: [{ teil, zeichen }] });
  }
  return gruppen;
}

/** "Mi 4. 11. 2026, 23:59"; a window shows where it starts. */
export function abgabeText(bis: string, ab: string | null): string {
  const uhr = /T(\d{2}:\d{2})/.exec(bis)?.[1];
  const ende = uhr ? `${datumText(bis)}, ${uhr}` : datumText(bis);
  return ab ? `${datumText(ab)} bis ${ende}` : ende;
}

/** "heute", "morgen", "in 3 Tagen". */
export function fristWort(tage: number): string {
  if (tage === 0) return "heute";
  if (tage === 1) return "morgen";
  return `in ${tage} Tagen`;
}
