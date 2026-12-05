import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { tauriBrettApi } from "../brett/api";
/** Hans' opening question when the prior-knowledge slip is open at the start of a lesson (0.8, I3). */
export const VORWISSEN_SATZ = "Rechts steht, was das Gehirn schon weiß. **Stimmt das so? Was weißt du noch dazu?**";
/** The commands of `app/src-tauri/src/zettel.rs` (0.8, I1/I2/I3); the rules are in the core. */
export const zettelApi = {
    stand: (brett) => invoke("zettel_stand", { brett }),
    antworten: (brett) => invoke("zettel_antworten", { brett }),
    tippen: (brett, eintrag) => invoke("zettel_tippen", { brett, eintrag }),
    ueberspringen: (brett) => invoke("zettel_vorwissen_ueberspringen", { brett }),
    schliessen: (brett) => invoke("zettel_schliessen", { brett }),
};
/** The slip of board `brett`, read again whenever its history may have grown (the tutor wrote on it). */
export function useZettel(brett, api = tauriBrettApi) {
    return useGelesen(brett, zettelApi.stand, api);
}
function useGelesen(brett, lese, api) {
    const [stand, setStand] = useState(null);
    useEffect(() => {
        setStand(null);
        if (!brett)
            return;
        let aus = false;
        let weg;
        // Outside the app or a board without a log: no slip.
        const lies = () => void lese(brett).then((s) => aus || setStand(s), () => aus || setStand(null));
        lies();
        api.beiVerlauf(lies).then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [brett, lese, api]);
    return stand;
}
export const abgehakt = (s) => s.eintraege.filter((e) => e.abgehakt).length;
export const fertig = (s) => s.eintraege.length > 0 && abgehakt(s) === s.eintraege.length;
/** The question currently being discussed: first un-ticked question that already has an answer tile. */
export function aktuelleFrage(s) {
    if (s.zettelart !== "frage")
        return null;
    return s.eintraege.find((e) => !e.abgehakt && e.kachel) ?? null;
}
/**
 * Every question answer tile of board `brett` (0.8, I2), as the core folds it from the history
 * (`zettel::antworten`): the violet number stays after the slip closes or a later one starts.
 */
export function fragenAntworten(brett, api = tauriBrettApi) {
    return useGelesen(brett, zettelApi.antworten, api) ?? [];
}
