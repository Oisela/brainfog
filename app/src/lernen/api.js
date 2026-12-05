import { convertFileSrc, invoke } from "@tauri-apps/api/core";
export const tauriLernApi = {
    lektionen: () => invoke("lektionen"),
    start: (lektion, stufe, t, tiefe) => invoke("lektion_start", { lektion, stufe, tiefe: tiefe ?? null, t }),
    tiefeVorschlag: () => invoke("tiefe_vorschlag"),
    aktion: (aktion, t) => invoke("lektion_aktion", { aktion, t }),
    stand: (t) => invoke("lektion_stand", { t }),
    applet: (key) => invoke("applet_quelle", { key }),
    voraussetzungen: (lektion) => invoke("lektion_voraussetzungen", { lektion }),
    codeUrl: (pfad) => convertFileSrc(pfad),
};
