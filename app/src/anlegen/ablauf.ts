import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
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
export function standardTitel(art: AnlegeArt, sprache: AppSprache = leseAppSprache()): string {
  return art === "pruefung"
    ? uebersetze(sprache, "Neue Prüfung", "New exam")
    : uebersetze(sprache, "Neuer Bereich", "New area");
}

export function dateiRolle(s: Schritt): DateiRolle | null {
  return s === "altpruefung" || s === "skript" || s === "uebung" ? s : null;
}

export function frage(s: Schritt, art: AnlegeArt, sprache: AppSprache = leseAppSprache()): string {
  switch (s) {
    case "titel":
      return art === "pruefung"
        ? uebersetze(sprache, "Wie heißt die Prüfung?", "What is the exam called?")
        : uebersetze(sprache, "Wie heißt der Bereich?", "What is this area called?");
    case "termin":
      return uebersetze(sprache, "Wann ist die Prüfung?", "When is the exam?");
    case "prof":
      return uebersetze(sprache, "Wer prüft?", "Who is the examiner?");
    case "hilfsmittel":
      return uebersetze(sprache, "Was darfst du benutzen?", "What aids are allowed?");
    case "lernbeginn":
      return uebersetze(sprache, "Ab wann lernst du dafür?", "When do you start studying for it?");
    case "altpruefung":
      return uebersetze(sprache, "Hast du Altprüfungen?", "Do you have past exams?");
    case "skript":
      return art === "pruefung"
        ? uebersetze(sprache, "Hast du ein Skript?", "Do you have lecture notes or a script?")
        : uebersetze(
            sprache,
            "Hast du Unterlagen, etwa ein Skript, Buch oder Paper?",
            "Do you have materials, such as notes, a book, or a paper?",
          );
    case "uebung":
      return uebersetze(sprache, "Hast du Übungsblätter?", "Do you have exercise sheets?");
    case "bestand":
      return art === "pruefung"
        ? uebersetze(sprache, "Das ist da, das fehlt", "What's ready, what's missing")
        : uebersetze(sprache, "Dein Bereich", "Your area");
  }
}
