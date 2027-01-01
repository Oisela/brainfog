import type { SchrittAnsicht, Stand, Stufe } from "./typen";
import { appLocale, leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";

// Wording and numbers for the lesson player. No learning rule lives here: the core decides
// what counts as solved; this only counts and formats what the core reported.

/** What a stage asks of the learner, in one short phrase (U12: the letter alone said nothing). */
export const STUFEN_TEXT: Record<Stufe, string> = {
  C: "mit Erklärung",
  H: "mit Hilfe",
  A: "aus dem Kopf",
};

export const STUFEN_TEXT_EN: Record<Stufe, string> = {
  C: "with explanation",
  H: "with hints",
  A: "from memory",
};

/** One sentence per stage for the choice at the start, following the masks of docs/FORMAT.md. */
export const STUFEN_SATZ: Record<Stufe, string> = {
  C: "Die Erklärungen sind offen und das Applet ist ganz da: du gehst den Weg mit und probierst die Fragen.",
  H: "Die wichtigen Schritte löst du zuerst selbst, das Applet zeigt nur die Zeichnung, Hinweise gibt es nach einem Versuch.",
  A: "Was du können sollst, ist verdeckt und das Applet ist aus: du löst selbst, Hinweise und Erklärung gibt es erst nach einem Versuch.",
};

export const STUFEN_SATZ_EN: Record<Stufe, string> = {
  C: "Explanations are open and the applet is fully active: follow along and try the questions.",
  H: "Solve the key steps yourself first; the applet shows only the drawing, hints unlock after an attempt.",
  A: "What you need to master is hidden and the applet is off: solve on your own, hints and explanation unlock after an attempt.",
};

export function stufenText(stufe: Stufe, sprache: AppSprache = leseAppSprache()): string {
  return sprache === "en" ? STUFEN_TEXT_EN[stufe] : STUFEN_TEXT[stufe];
}

export function stufenSatz(stufe: Stufe, sprache: AppSprache = leseAppSprache()): string {
  return sprache === "en" ? STUFEN_SATZ_EN[stufe] : STUFEN_SATZ[stufe];
}

/** "Mit Erklärung": the phrase as a name, capitalized. */
export function stufenName(stufe: Stufe, sprache: AppSprache = leseAppSprache()): string {
  const t = stufenText(stufe, sprache);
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

/** A measured value with four significant digits in the active UI locale (U6: it had 17). */
export function messwertText(wert: number, sprache: AppSprache = leseAppSprache()): string {
  if (!Number.isFinite(wert)) return String(wert);
  const loc = sprache === "en" ? appLocale("en") : "de";
  if (wert !== 0 && (Math.abs(wert) >= 1e6 || Math.abs(wert) < 1e-3)) {
    const [mantisse, exponent] = wert.toExponential(3).split("e");
    return `${Number(mantisse).toLocaleString(loc, { maximumSignificantDigits: 4 })} · 10^${Number(exponent)}`;
  }
  return wert.toLocaleString(loc, { maximumSignificantDigits: 4 });
}

/** "Aus dem Kopf, bei Schritt 3." for the running lesson. */
/** The clock of the breaks runs while a lesson is under way, not in its own pause or at its end. */
export function lerntInLektion(s: Stand | null): boolean {
  return !!s && !s.pause && s.ansicht.phase !== "bereit" && s.ansicht.phase !== "beendet";
}

export function laufText(s: Stand, sprache: AppSprache = leseAppSprache()): string {
  const wo =
    s.ansicht.phase === "einleitung"
      ? uebersetze(sprache, "bei der Einleitung", "at the introduction")
      : s.ansicht.phase === "kernaussage"
        ? uebersetze(sprache, "bei der Kernaussage", "at the key takeaway")
        : uebersetze(
            sprache,
            `bei Schritt ${Math.max(1, s.ansicht.schritte.length)}`,
            `at step ${Math.max(1, s.ansicht.schritte.length)}`,
          );
  return `${stufenName(s.ansicht.stufe, sprache)}, ${wo}.`;
}
