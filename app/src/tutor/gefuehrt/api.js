import { Channel, invoke } from "@tauri-apps/api/core";
import { pdfLesen } from "../../api";
import { pdfTexte } from "../../ansichten/pdf-laden";
import { einrichten } from "../verbindungen";
/** The sha256 of a file for the description of a source; a nicety, not worth failing over. */
async function pruefsumme(daten) {
    try {
        const summe = await crypto.subtle.digest("SHA-256", daten);
        return Array.from(new Uint8Array(summe), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    catch {
        return null;
    }
}
export const tauriGefuehrtApi = {
    stand: () => einrichten().then(() => invoke("gefuehrt_stand")),
    suche: (thema) => invoke("gefuehrt_suche", { thema }),
    start: (w, lektionen) => invoke("gefuehrt_start", {
        thema: w.thema,
        modus: w.modus,
        modell: w.modell,
        aufwand: w.aufwand,
        lektionen,
        quelle: w.quelle?.id ?? null,
    }),
    laden: (id) => invoke("gefuehrt_laden", { id }),
    aktion: (id, aktion) => invoke("gefuehrt_aktion", { id, aktion }),
    zug: (id, art, stueck) => {
        const kanal = new Channel();
        kanal.onmessage = (m) => stueck(m.text);
        return invoke("gefuehrt_zug", { id, art, kanal });
    },
    gehirnbild: (id) => invoke("gefuehrt_gehirnbild", { id }),
    // The same process as the free tutor's: one `claude` runs at a time (the shared slot).
    abbrechen: () => invoke("tutor_frei_abbrechen"),
    quelleLesen: async (datei) => {
        const daten = await pdfLesen(datei);
        // Before pdf.js: it may hand the buffer over to its worker.
        const hash = await pruefsumme(daten);
        const seiten = await pdfTexte(daten);
        return invoke("quelle_text_ablegen", { datei, seiten, hash });
    },
};
