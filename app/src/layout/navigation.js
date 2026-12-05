import { createContext, useContext } from "react";
/**
 * The four tabs in their fixed order (Themen, Prüfung, Karten, Mehr). An empty one stays hidden and
 * its key stays with it, so the same digit always leads to the same place. "Mehr" opens its first
 * part.
 */
export const FACH_REITER = [
    { id: "themen", titel: "Themen", symbol: "themen", taste: "1" },
    { id: "probe", titel: "Prüfung", symbol: "uhr", taste: "2" },
    { id: "karten", titel: "Karten", symbol: "wiederholen", taste: "3" },
    { id: "stufen", titel: "Mehr", symbol: "inhalt", taste: "4" },
];
/** Behind "Mehr": what left the front of a subject (0.8.20: reading, applets, exam details, stages). */
export const MEHR_REITER = [
    { id: "stufen", titel: "Stufen und Angaben" },
    { id: "aufgaben", titel: "Aufgaben" },
    { id: "applets", titel: "Applets" },
    { id: "lesen", titel: "Lesen" },
];
/** Outside the shell (tests, playground) navigation does nothing. */
export const NavigationKontext = createContext({
    lernpfad: () => { },
    lernZiel: null,
    alleLektionen: () => { },
    oeffneFach: () => { },
    fachZiel: null,
    oeffneKnoten: () => { },
    knotenZiel: null,
    geheZu: () => { },
    leistenKlick: 0,
});
export function useNavigation() {
    return useContext(NavigationKontext);
}
export const NotizNavigationKontext = createContext({
    oeffneNotiz: () => { },
    notizZiel: null,
});
export function useNotizNavigation() {
    return useContext(NotizNavigationKontext);
}
