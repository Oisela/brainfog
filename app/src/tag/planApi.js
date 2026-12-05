import { invoke } from "@tauri-apps/api/core";
export const tauriPlanApi = {
    seite: () => invoke("plan_seite"),
    entscheiden: (id, uebernehmen) => invoke("plan_vorschlag_entscheiden", { id, uebernehmen }),
    restVorschlagen: (art) => invoke("plan_rest_vorschlagen", { art }),
};
