import type { SchrittAnsicht, Stand, Stufe } from "./typen";

// Wording and numbers for the lesson player. No learning rule lives here: the core decides
// what counts as solved; this only counts and formats what the core reported.

/** What a stage asks of the learner, in one short phrase (U12: the letter alone said nothing). */
export const STUFEN_TEXT: Record<Stufe, string> = {
  C: "mit Erklärung",
  H: "mit Hilfe",
  A: "aus dem Kopf",
};

/** One sentence per stage for the choice at the start, following the masks of docs/FORMAT.md. */
export const STUFEN_SATZ: Record<Stufe, string> = {
  C: "Die Erklärungen sind offen und das Applet ist ganz da: du gehst den Weg mit und probierst die Fragen.",
  H: "Die wichtigen Schritte löst du zuerst selbst, das Applet zeigt nur die Zeichnung, Hinweise gibt es nach einem Versuch.",
  A: "Was du können sollst, ist verdeckt und das Applet ist aus: du löst selbst, Hinweise und Erklärung gibt es erst nach einem Versuch.",
};

/** "Mit Erklärung": the phrase as a name, capitalized. */
export function stufenName(stufe: Stufe): string {
  const t = STUFEN_TEXT[stufe];
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export interface Bilanz {
  /** Solved without hint and without the solution. */
  allein: number;
  /** Solved, but with a hint or after looking at the solution. */
  mitHilfe: number;
  /** Not solved: skipped or left open. */
  offen: number;
}

/**
 * End-of-lesson tally over the steps with a question (U10). A bet is a prediction, not a task, so pure bet steps
 * do not count. A correct answer opens the solution by itself, so `loesung` alone says nothing about help: a
 * step counts as alone when its last verdict is correct (also a self comparison) and no hint was needed.
 */
export function bilanz(schritte: readonly SchrittAnsicht[]): Bilanz {
  const b: Bilanz = { allein: 0, mitHilfe: 0, offen: 0 };
  for (const s of schritte) {
    if (!s.frage) continue;
    if (!s.geloest) b.offen += 1;
    else if (s.ergebnis === "richtig" && s.hinweise.length === 0) b.allein += 1;
    else b.mitHilfe += 1;
  }
  return b;
}

/** A measured value with four significant digits in German notation (U6: it had 17). */
export function messwertText(wert: number): string {
  if (!Number.isFinite(wert)) return String(wert);
  if (wert !== 0 && (Math.abs(wert) >= 1e6 || Math.abs(wert) < 1e-3)) {
    const [mantisse, exponent] = wert.toExponential(3).split("e");
    return `${Number(mantisse).toLocaleString("de", { maximumSignificantDigits: 4 })} · 10^${Number(exponent)}`;
  }
  return wert.toLocaleString("de", { maximumSignificantDigits: 4 });
}

/** "Aus dem Kopf, bei Schritt 3." for the running lesson. */
/** The clock of the breaks runs while a lesson is under way, not in its own pause or at its end. */
export function lerntInLektion(s: Stand | null): boolean {
  return !!s && !s.pause && s.ansicht.phase !== "bereit" && s.ansicht.phase !== "beendet";
}

export function laufText(s: Stand): string {
  const wo =
    s.ansicht.phase === "einleitung"
      ? "bei der Einleitung"
      : s.ansicht.phase === "kernaussage"
        ? "bei der Kernaussage"
        : `bei Schritt ${Math.max(1, s.ansicht.schritte.length)}`;
  return `${stufenName(s.ansicht.stufe)}, ${wo}.`;
}
