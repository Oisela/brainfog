import { invoke } from "@tauri-apps/api/core";
import { dateienApi } from "../ansichten/ersterStartLogik";
import { explorerApi } from "../explorer/api";
/** Commands of Settings › Dateien (`app/src-tauri/src/dateien.rs`); rules live in `lern_core::dateien`. */
export const einstellungenDateienApi = {
    vaults: dateienApi.vaults,
    einrichten: dateienApi.einrichten,
    entfernen: dateienApi.entfernen,
    einlesen: dateienApi.einlesen,
    baum: explorerApi.baum,
    schalter: (vault, ordner) => invoke("dateien_schalter", { vault, ordner }),
    schalterSetzen: (vault, ordner, schalter, an) => invoke("dateien_schalter_setzen", { vault, ordner, schalter, an }),
    einordnenVorschlagen: (vault, ordner) => invoke("dateien_einordnen_vorschlagen", { vault, ordner }),
    einordnenBestaetigen: (vault, datei, art, herkunft, geaendert) => invoke("dateien_einordnen_bestaetigen", { vault, datei, art, herkunft, geaendert }),
    driveBefehl: () => invoke("dateien_drive_befehl"),
    driveBefehlSetzen: (befehl) => invoke("dateien_drive_befehl_setzen", { befehl }),
};
/** The four switches as the page shows them; `cortex` only for top-level folders. */
export const SCHALTER = [
    { schalter: "cortex", titel: "Ist ein Cortex", text: "Aus: bleibt sichtbar, wird aber nicht gelernt. An legt Whiteboards, Applets und Lektionen an." },
    { schalter: "lesen", titel: "Tutor darf hier lesen", text: "Aus: Der Tutor sieht diese Dateien nicht." },
    { schalter: "ablegen", titel: "Tutor darf hier ablegen", text: "Notizen, Whiteboards und Applets hier speichern." },
    { schalter: "verschieben", titel: "Verschieben erlaubt", text: "In 0.5 nur auf deinen Klick." },
];
