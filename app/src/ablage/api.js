import { invoke } from "@tauri-apps/api/core";
import { altpruefungen, anschauen, blaetter, faecherUebersicht, leseplan } from "../api";
import { tauriLernApi } from "../lernen/api";
async function oder(p, leer, fehler) {
    try {
        return await p;
    }
    catch (e) {
        fehler.push(String(e));
        return leer;
    }
}
export const tauriAblageApi = {
    uebersicht: faecherUebersicht,
    async fach(fachId) {
        const fehler = [];
        const [alle, a, plan, b, alt] = await Promise.all([
            oder(tauriLernApi.lektionen(), [], fehler),
            oder(anschauen(fachId), [], fehler),
            oder(leseplan(fachId), null, fehler),
            oder(blaetter(fachId), [], fehler),
            oder(altpruefungen(fachId).then((x) => x.pruefungen), [], fehler),
        ]);
        return { lektionen: alle.filter((l) => l.fach === fachId), anschauen: a, plan, blaetter: b, pruefungen: alt, fehler };
    },
    befehl: (z) => invoke("ablage_befehl", { art: z.art, ziel: z.ziel, titel: z.titel }),
};
