import { Channel, invoke } from "@tauri-apps/api/core";
import { einrichten } from "../verbindungen";
import { stueckOderVorschau } from "../../brett/vorschau";
let offen = null;
/** Reports the open Explorer Markdown file ID to the tutor bar (`null` when none is open). */
export function meldeOffeneDatei(id) {
    offen = id;
}
/** Fixed ID of the Markdown file currently open in the Explorer, if any. */
export const offeneDatei = () => offen;
export const tauriFreiApi = {
    stand: () => einrichten().then(() => invoke("tutor_frei_stand")),
    frage: (frage, kontext, stueck) => {
        const kanal = new Channel();
        kanal.onmessage = (m) => stueckOderVorschau(m, stueck);
        return invoke("tutor_frei_frage", { frage, kontext, kanal });
    },
    leeren: () => invoke("tutor_frei_leeren"),
    oeffnen: (id) => invoke("tutor_frei_oeffnen", { id }),
    loeschen: (id) => invoke("tutor_frei_loeschen", { id }),
    vorhabenAusfuehren: (id) => invoke("tutor_vorhaben_ausfuehren", { id }),
    vorhabenVerwerfen: (id) => invoke("tutor_vorhaben_verwerfen", { id }),
    blattLesen: (datei) => invoke("tutor_blatt_lesen", { datei }),
    blattEintragen: (schluessel, wahl) => invoke("tutor_blatt_eintragen", { schluessel, wahl }),
    abbrechen: () => invoke("tutor_frei_abbrechen"),
};
