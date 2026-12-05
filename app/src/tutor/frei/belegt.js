import { useEffect, useSyncExternalStore } from "react";
/** How many mounted parts claim something; the claim holds while at least one does. */
function zaehler() {
    let zahl = 0;
    const lauscher = new Set();
    function melde(neu) {
        zahl = neu;
        for (const l of lauscher)
            l();
    }
    function abonniere(l) {
        lauscher.add(l);
        return () => lauscher.delete(l);
    }
    return {
        useMelden(aktiv) {
            useEffect(() => {
                if (!aktiv)
                    return;
                melde(zahl + 1);
                return () => melde(zahl - 1);
            }, [aktiv]);
        },
        useAn() {
            return useSyncExternalStore(abonniere, () => zahl > 0, () => false);
        },
    };
}
// Who has the tutor right now. A lesson has its own bar, and a mock exam must have none at all, so
// the panel that is otherwise everywhere steps back for both.
const belegt = zaehler();
/** The panel of the whole app is out of the way while this runs. */
export const useTutorBelegen = belegt.useMelden;
export const useTutorBelegt = belegt.useAn;
// The page "Tutor" stands at its start (no chat, no session open): Hans' bar shows the start card (UI-G-3).
const start = zaehler();
export const useTutorStartZeigen = start.useMelden;
export const useTutorStartOffen = start.useAn;
// The tutor window (board, PDF, tafel) is open: it needs the height, so the start card waits (TESTWEG-4).
const fenster = zaehler();
export const useTutorFensterZeigen = fenster.useMelden;
export const useTutorFensterOffen = fenster.useAn;
