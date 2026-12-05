import { invoke } from "@tauri-apps/api/core";
/** The last known state from local files, without the network. */
export function nachrichtenStand() {
    return invoke("nachrichten_stand");
}
/** Fetches what is due. While the news are off nothing is, so no request goes out. */
export function nachrichtenAktualisieren() {
    return invoke("nachrichten_aktualisieren");
}
/** The learner's yes or no. */
export function nachrichtenAnSetzen(an) {
    return invoke("nachrichten_an_setzen", { an });
}
/** Takes the offer away for good; the news stay off. */
export function nachrichtenAngebotWeg() {
    return invoke("nachrichten_angebot_weg");
}
export function nachrichtenThemaSetzen(thema, an) {
    return invoke("nachrichten_thema_setzen", { thema, an });
}
export function nachrichtenQuelleHinzufuegen(name, adresse, thema) {
    return invoke("nachrichten_quelle_hinzufuegen", { name, adresse, thema });
}
export function nachrichtenQuelleEntfernen(adresse) {
    return invoke("nachrichten_quelle_entfernen", { adresse });
}
/** Opens a line in the default browser. The shell only accepts addresses from the feeds. */
export function nachrichtOeffnen(link) {
    return invoke("nachricht_oeffnen", { link });
}
