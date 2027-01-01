import { lies, loesche, schreib } from "../einstellungen/speicher";
import type { EinfuehrungModus } from "./rundgang.daten";

export const RUNDGANG_GESEHEN_KEY = "brainfog.rundgang.gesehen.v1";
export const LEKTION_TUTORIAL_GESEHEN_KEY = "brainfog.lektionTutorial.gesehen.v1";

function schluesselFuer(modus: EinfuehrungModus): string {
  return modus === "lektion" ? LEKTION_TUTORIAL_GESEHEN_KEY : RUNDGANG_GESEHEN_KEY;
}

/** Returns true if the user already completed or dismissed the given walkthrough. */
export function istEinfuehrungGesehen(modus: EinfuehrungModus): boolean {
  return lies(schluesselFuer(modus)) === "1";
}

/** Persists that the given walkthrough was seen or skipped so it never nags again. */
export function markiereEinfuehrungGesehen(modus: EinfuehrungModus): void {
  schreib(schluesselFuer(modus), "1");
}

/** Clears persisted walkthrough state (one mode or both). */
export function setzeEinfuehrungZurueck(modus?: EinfuehrungModus): void {
  if (!modus || modus === "rundgang") loesche(RUNDGANG_GESEHEN_KEY);
  if (!modus || modus === "lektion") loesche(LEKTION_TUTORIAL_GESEHEN_KEY);
}
