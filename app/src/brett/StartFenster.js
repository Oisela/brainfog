import { jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { lektionFenster } from "./lektion";
import { LektionFenster } from "./LektionFenster";
import { tutorBrett } from "./seite";
import { UebungFenster } from "./UebungFenster";
const brettId = () => tutorBrett.zustand()?.brett ?? null;
/**
 * The windows "Lektion erstellen" and "Übung starten", mounted in the shell and not in the head of
 * the whiteboard (4. 12.): a preparation put away goes on while he is on another page, and
 * the header brings the window back. VH2: each preparation has its window and its chat, so
 * several run side by side; one is shown, the others stay mounted and put away.
 */
export function StartFenster() {
    const fenster = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.fenster);
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    return (_jsx(_Fragment, { children: fenster.map(({ key, wo }) => wo.uebung ? (_jsx(UebungFenster, { wo: wo, brett: brett, schluessel: key }, key)) : (_jsx(LektionFenster, { wo: wo, schluessel: key }, key))) }));
}
