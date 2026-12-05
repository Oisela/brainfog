import { invoke } from "@tauri-apps/api/core";
export const tauriEingangApi = {
    stand: () => invoke("eingang_stand"),
    bestaetigen: (id, stand, aussage, text, ohneOffene) => invoke("knoten_bestaetigen", { id, stand, aussage, text, ohneOffene }),
    zuruecknehmen: (id, stand) => invoke("knoten_zuruecknehmen", { id, stand }),
    ablehnen: (id, stand) => invoke("knoten_ablehnen", { id, stand }),
    zurueckholen: (id) => invoke("knoten_zurueckholen", { id }),
};
