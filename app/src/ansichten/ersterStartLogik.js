import { Channel, invoke } from "@tauri-apps/api/core";
/** Commands of `app/src-tauri/src/dateien.rs`; rules live in `lern_core::dateien`. */
export const dateienApi = {
    vaults: () => invoke("dateien_vaults"),
    einrichten: (pfad) => invoke("dateien_einrichten", { pfad }),
    entfernen: (vault) => invoke("dateien_entfernen", { vault }),
    ordner: (vault) => invoke("dateien_ordner", { vault }),
    cortex: (vault, ordner) => invoke("dateien_schalter_setzen", { vault, ordner, schalter: "cortex", an: true }),
    einlesen: (vault, stand) => {
        const kanal = new Channel();
        if (stand)
            kanal.onmessage = (m) => stand(m.fertig, m.gesamt);
        return invoke("dateien_einlesen", { vault, kanal });
    },
};
/** Set while "Claude verbinden" was skipped; the hint at the top stays until a connection is ready. */
export const CLAUDE_OFFEN_KEY = "lern.claudeOffen";
/**
 * A connection the tutor can use now: this build knows its kind, and its key (if it needs one) is there,
 * or `claude` is signed in for the subscription.
 */
export function claudeBereit(stand, art) {
    return (!stand.kaputt &&
        stand.daten.verbindungen.some((v) => (!art || v.art === art) &&
            (v.art !== "claude-abo" || stand.abo_angemeldet === true) &&
            stand.arten.some((a) => a.art === v.art) &&
            (!v.schluessel || stand.schluessel_da[v.id] === true)));
}
/** Second device: every folder chosen was already set up elsewhere, so its Cortex choice exists. */
export function nurClaude(gewaehlt) {
    return gewaehlt.length > 0 && gewaehlt.every((e) => e.schon_bekannt);
}
/** Reads the vaults in one after the other; a failing one is reported and the rest still runs. */
export async function liesAlleEin(ids, einlesen, melde) {
    const fertig = ids.map(() => 0);
    const gesamt = ids.map(() => 0);
    const fehler = [];
    const summe = (z) => z.reduce((a, b) => a + b, 0);
    const sende = (laeuft) => melde({ fertig: summe(fertig), gesamt: summe(gesamt), laeuft, fehler: [...fehler] });
    sende(true);
    for (const [i, id] of ids.entries()) {
        try {
            await einlesen(id, (f, g) => {
                fertig[i] = f;
                gesamt[i] = g;
                sende(true);
            });
        }
        catch (e) {
            fehler.push(String(e));
        }
    }
    sende(false);
}
