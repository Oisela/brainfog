import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { hilfsmittelSetzen, pruefungsdatumSetzen, prueferSetzen } from "../api";
/** What the learning paths of a subject cover of its script and past exams. */
export function abdeckung(fachId) {
    return invoke("fach_abdeckung", { fachId });
}
async function dateienWaehlen() {
    const wahl = await open({
        multiple: true,
        title: "PDFs wählen",
        filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    return wahl ?? [];
}
export const tauriAnlegenApi = {
    fachAnlegen: (titel, pruefung) => invoke("fach_anlegen", { titel, pruefung }),
    fachZuruecknehmen: (fachId) => invoke("fach_zuruecknehmen", { fachId }),
    terminSetzen: pruefungsdatumSetzen,
    prueferSetzen,
    hilfsmittelSetzen,
    lernbeginnSetzen: (fachId, datum) => invoke("lernbeginn_setzen", { fachId, datum }),
    dateienWaehlen,
    dateiAufnehmen: (fachId, rolle, pfad) => invoke("datei_aufnehmen", { fachId, rolle, pfad }),
    dateiZuruecknehmen: (quelle, kopie) => invoke("datei_zuruecknehmen", { quelle, kopie }),
    bestand: (fachId, pruefung) => invoke("fach_bestand", { fachId, pruefung }),
};
