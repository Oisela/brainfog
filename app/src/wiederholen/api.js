import { invoke } from "@tauri-apps/api/core";
/** All cards of a subject, locked ones too. Reading them frees nothing. */
export function kartenListe(fachId) {
    return invoke("karten_liste", { fachId });
}
/** Optional subject filter when opening "Wiederholen" from a Cortex (4. 12.). */
let filterFach = null;
export const wiederholenFach = {
    lies: () => filterFach,
    setze(id) {
        filterFach = id;
    },
};
export const tauriWiederholenApi = {
    heute: () => invoke("wiederholen_heute"),
    starten: () => invoke("wiederholen_starten"),
    bewerten: (sitzung, karte, note) => invoke("karte_bewerten", { sitzung, karte, note }),
    mc: (sitzung, karte, antwort) => invoke("karte_mc_bewerten", { sitzung, karte, antwort }),
    beenden: (sitzung) => invoke("wiederholen_beenden", { sitzung }),
    schlecht: (sitzung, karte) => invoke("karte_schlecht", { sitzung, karte }),
    markieren: (sitzung, karte, grund) => invoke("karte_markieren", { sitzung, karte, grund }),
    entwurf: (karte) => invoke("karte_entwurf", { karte }),
    speichern: (karte, stand, felder) => invoke("karte_speichern", { karte, stand, felder }),
};
