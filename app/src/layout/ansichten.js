export const ORTE = [
    { id: "heute", titel: "Home", kuerzel: "Strg+1", ansicht: "heute", bereich: "lernen" },
    { id: "tutor", titel: "Tutor", kuerzel: "Strg+2", ansicht: "tutor", bereich: "lernen" },
    { id: "gehirn", titel: "Gehirn", kuerzel: "Strg+3", ansicht: "gehirn", bereich: "lernen" },
    { id: "faecher", titel: "Cortex", kuerzel: "Strg+4", ansicht: "faecher", bereich: "lernen" },
    { id: "dateien", titel: "Dateien", kuerzel: "Strg+5", ansicht: "dateien", bereich: "lernen" },
    // No shortcut: Ctrl+6 would have to go into the app's help skill and the tutor's prompt (crates/) too.
    { id: "tafel", titel: "Tafel", ansicht: "tafel", bereich: "lernen" },
    // A place of its own (0.8.30): the coach is not built into the notes. No shortcut, as for Tafel.
    { id: "schreiben", titel: "Schreiben", ansicht: "schreiben", bereich: "lernen" },
    { id: "bau", titel: "Bau", symbol: "aufgaben", kuerzel: "Strg+9", ansicht: "bau", bereich: "werkstatt" },
    { id: "einstellungen", titel: "Einstellungen", symbol: "einstellungen", kuerzel: "Strg+,", ansicht: "einstellungen", bereich: "werkstatt" },
];
/**
 * Sub-views under "Cortex": Übersicht (the cortex view itself) and Wiederholen (quick cards without
 * the tutor, back since 0.8.5 I1). Eingang is out of the menu in 0.8.7 (A1) and reached from Home.
 */
export const ABLAGE_ANSICHTEN = [
    { id: "faecher", titel: "Übersicht" },
    { id: "wiederholen", titel: "Wiederholen" },
];
/** Views still built but out of the header and the row; reachable from views or by link. */
const VERSTECKT = [
    { id: "eingang", titel: "Eingang", ort: "heute" },
    { id: "lernen", titel: "Lernen", ort: "faecher" },
    { id: "ablage", titel: "Ablage", ort: "dateien" },
    { id: "notizen", titel: "Notizen", ort: "dateien" },
];
/** Every view with its name (feedback lists, links in "Was ist neu"). */
export const ANSICHTEN = [
    ...ORTE.map((o) => ({ id: o.ansicht, titel: o.titel })),
    ...ABLAGE_ANSICHTEN.filter((a) => a.id !== "faecher").map((a) => ({ id: a.id, titel: a.titel })),
    ...VERSTECKT.map(({ id, titel }) => ({ id, titel })),
];
export function istAnsicht(wert) {
    return ANSICHTEN.some((a) => a.id === wert);
}
/** The place a view belongs to, so the header can mark it. */
export function ortVon(ansicht) {
    if (ABLAGE_ANSICHTEN.some((a) => a.id === ansicht))
        return "faecher";
    const versteckt = VERSTECKT.find((a) => a.id === ansicht);
    if (versteckt)
        return versteckt.ort;
    return ansicht;
}
/** The name of a view, for the label of the main area. */
export function titelVon(ansicht) {
    return ANSICHTEN.find((a) => a.id === ansicht)?.titel ?? "";
}
