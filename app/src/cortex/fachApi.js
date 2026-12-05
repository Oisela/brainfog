import { invoke } from "@tauri-apps/api/core";
/** The topics of a subject as blocks, with the box of each (Cortex overview and "Fach: Themen"). */
export function themenBloecke(fach) {
    return invoke("themen_bloecke", { fach });
}
/** `#rrggbb`, or `null` to go back to the colour by position. */
export function fachFarbeSetzen(fach, farbe) {
    return invoke("fach_farbe_setzen", { fach, farbe });
}
/** Pauses a subject (`an`) or ends its pause, from today on. */
export function fachPauseSetzen(fach, an) {
    return invoke("fach_pause_setzen", { fach, an });
}
/** The archived lessons of a subject. */
export function lektionenArchivListe(fach) {
    return invoke("lektionen_archiv_liste", { fach });
}
/**
 * Archives (`an`) or restores the lessons of a topic, single lessons, or the whole subject.
 * `trocken` only returns what would change.
 */
export function lektionenArchivieren(fach, ziel, an, trocken) {
    return invoke("lektionen_archivieren", {
        fach,
        thema: ziel.thema ?? null,
        lektionen: ziel.lektionen ?? null,
        an,
        trocken,
    });
}
/** Deadlines of all subjects, or of one. */
export function fristenLaden(fach) {
    return invoke("fristen_laden", { fach: fach ?? null });
}
export const taschenrechnerSetzen = (fachId, erlaubt) => invoke("taschenrechner_setzen", { fachId, erlaubt });
// Switches of 0.8.21 (A3); `null` removes the line, the core logs every change.
export const uebungZweckSetzen = (fachId, zweck) => invoke("uebung_zweck_setzen", { fachId, zweck });
export const notationSetzen = (fachId, notation) => invoke("notation_setzen", { fachId, notation });
export const blattZweckSetzen = (blatt, zweck) => invoke("blatt_zweck_setzen", { blatt, zweck });
export const formSetzen = (fachId, form) => invoke("form_setzen", { fachId, form });
export const lernmittelListe = (fachId) => invoke("lernmittel_liste", { fachId });
export const lernmittelSetzen = (fachId, datei, entscheidung, text) => invoke("lernmittel_setzen", { fachId, datei, entscheidung, text });
export const aufsparenOffen = (fachId) => invoke("aufsparen_offen", { fachId });
export const aufsparenEntscheiden = (vorschlag, uebernehmen) => invoke("aufsparen_entscheiden", { vorschlag, uebernehmen });
export const tauriKartenSeiteApi = {
    geordnet: (fachId, nach, art) => invoke("karten_geordnet", { fachId, nach, art }),
    zumVerbessern: (fachId) => invoke("karten_zum_verbessern", { fachId }),
    vorschlaegeLesen: (fachId, antwort) => invoke("karten_vorschlaege_lesen", { fachId, antwort }),
    entscheiden: (karte, stand, felder) => invoke("karte_verbessern_entscheiden", { karte, stand, felder }),
};
