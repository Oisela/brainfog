const PRUEFUNG = [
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
const GEBIET = ["titel", "skript", "uebung", "bestand"];
export function schritte(art) {
    return art === "pruefung" ? PRUEFUNG : GEBIET;
}
/** The title of a subject whose name question was skipped; it can be renamed any time. */
export function standardTitel(art) {
    return art === "pruefung" ? "Neue Prüfung" : "Neuer Bereich";
}
export function dateiRolle(s) {
    return s === "altpruefung" || s === "skript" || s === "uebung" ? s : null;
}
export function frage(s, art) {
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
