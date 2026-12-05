import { lies, schreib } from "../einstellungen/speicher";
export const STUFEN = [
    { id: "aus", titel: "Aus" },
    { id: "woerter", titel: "Wörter" },
    { id: "saetze", titel: "Sätze" },
];
const STUFE_KEY = "lern.schreiben.stufe";
/**
 * The stage a text opens with, set per device in Einstellungen › Schreiben; "Wörter" if unset.
 * Changing the stage in the coach line holds only for the open text.
 */
export function startStufe() {
    const s = lies(STUFE_KEY);
    return STUFEN.some((x) => x.id === s) ? s : "woerter";
}
export function merkeStartStufe(s) {
    schreib(STUFE_KEY, s);
}
/** The words in the coach line; with a references section also the count without it (feature 6). */
export function woerterText(z) {
    if (!z)
        return "";
    const wort = (n) => `${n} ${n === 1 ? "Wort" : "Wörter"}`;
    return z.without_references === z.words
        ? wort(z.words)
        : `${wort(z.words)}, ${z.without_references} ohne Literaturverzeichnis`;
}
/** The marks in the coach line; none: nothing to say. */
export function markenText(n) {
    return n === 0 ? "" : `${n} ${n === 1 ? "Marke" : "Marken"}`;
}
