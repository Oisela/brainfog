import { useSyncExternalStore } from "react";
import { faecherUebersicht, notizenListe } from "../api";
const LEER = { liste: null, faecher: [], fehler: null };
/**
 * One copy of the notes for every place that shows them: the tree lives in the sidebar, the page
 * in the main area, and a move in one must show in the other at once.
 */
export function neuerBestand() {
    let z = LEER;
    const hoerer = new Set();
    function setze(neu) {
        z = { ...z, ...neu };
        for (const f of hoerer)
            f();
    }
    return {
        zustand: () => z,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        laden: () => notizenListe().then((liste) => setze({ liste, fehler: null }), (e) => setze({ fehler: String(e) })),
        // Subjects only group and name: without them every note still shows.
        ladeFaecher: () => faecherUebersicht().then((u) => setze({ faecher: u.faecher }), () => { }),
        vonVorn: () => setze(LEER),
    };
}
export const notizBestand = neuerBestand();
export function useNotizBestand() {
    return useSyncExternalStore(notizBestand.abonniere, notizBestand.zustand);
}
