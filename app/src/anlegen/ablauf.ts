import type { DateiRolle } from "./api";

// The order of the questions. A field has no exam: no date, no examiner, no aids, no past exams,
// and a learning start would steer nothing there. An examiner or aids would even make it a
// subject with an exam, so those questions must not come.

export type AnlegeArt = "pruefung" | "gebiet";

export type Schritt =
  | "titel"
  | "termin"
  | "prof"
  | "hilfsmittel"
  | "lernbeginn"
  | "altpruefung"
  | "skript"
  | "uebung"
  | "bestand";

const PRUEFUNG: readonly Schritt[] = [
  "titel",
  "termin",
  "prof",
  "hilfsmittel",
  "lernbeginn",
  "altpruefung",
  "skript",
  "uebung",
  "bestand",
];
const GEBIET: readonly Schritt[] = ["titel", "skript", "uebung", "bestand"];

export function schritte(art: AnlegeArt): readonly Schritt[] {
  return art === "pruefung" ? PRUEFUNG : GEBIET;
}

/** The title of a subject whose name question was skipped; it can be renamed any time. */
export function standardTitel(art: AnlegeArt): string {
  return art === "pruefung" ? "Neue Prüfung" : "Neuer Bereich";
}

export function dateiRolle(s: Schritt): DateiRolle | null {
  return s === "altpruefung" || s === "skript" || s === "uebung" ? s : null;
}

export function frage(s: Schritt, art: AnlegeArt): string {
  switch (s) {
    case "titel":
      return art === "pruefung" ? "Wie heißt die Prüfung?" : "Wie heißt der Bereich?";
    case "termin":
      return "Wann ist die Prüfung?";
    case "prof":
      return "Wer prüft?";
    case "hilfsmittel":
      return "Was darfst du benutzen?";
    case "lernbeginn":
      return "Ab wann lernst du dafür?";
    case "altpruefung":
      return "Hast du Altprüfungen?";
    case "skript":
      return art === "pruefung" ? "Hast du ein Skript?" : "Hast du Unterlagen, etwa ein Skript, Buch oder Paper?";
    case "uebung":
      return "Hast du Übungsblätter?";
    case "bestand":
      return art === "pruefung" ? "Das ist da, das fehlt" : "Dein Bereich";
  }
}
