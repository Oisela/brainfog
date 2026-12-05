import { invoke } from "@tauri-apps/api/core";
export const tauriTagApi = {
    checkinVorschau: () => invoke("checkin_vorschau"),
    checkinAbschliessen: (punkte) => invoke("checkin_abschliessen", { punkte }),
    checkoutVorschau: () => invoke("checkout_vorschau"),
    checkoutAbschliessen: (notiz, morgen) => invoke("checkout_abschliessen", { notiz, morgen }),
    woche: () => invoke("woche_stand"),
    punktAbhaken: (id) => invoke("punkt_abhaken", { id }),
    ziel: (id) => invoke("tag_ziel", { id }),
};
