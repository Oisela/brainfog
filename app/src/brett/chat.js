import { lesezeit } from "./block";
import { tempo } from "./tempo";
let aktuell = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null };
const hoerer = new Set();
function selbeFrage(a, b) {
    if (a === b)
        return true;
    if (!a || !b)
        return false;
    return (a.brett === b.brett &&
        a.frage === b.frage &&
        a.text === b.text &&
        a.kachel === b.kachel &&
        a.optionen.length === b.optionen.length &&
        a.optionen.every((o, i) => o.text === b.optionen[i].text && o.erklaerung === b.optionen[i].erklaerung));
}
/** Shared state between the playing whiteboard and the tutor bar: current sentence, open question, paused flag. */
export const chat = {
    zustand: () => aktuell,
    abonniere(fn) {
        hoerer.add(fn);
        return () => {
            hoerer.delete(fn);
        };
    },
    setze(teil) {
        const neu = {
            satz: teil.satz !== undefined ? teil.satz : aktuell.satz,
            frage: teil.frage !== undefined ? (selbeFrage(teil.frage, aktuell.frage) ? aktuell.frage : teil.frage) : aktuell.frage,
            angehalten: teil.angehalten !== undefined ? teil.angehalten : aktuell.angehalten,
            spielt: teil.spielt !== undefined ? teil.spielt : aktuell.spielt,
            weiter: teil.weiter !== undefined ? teil.weiter : aktuell.weiter,
            stimme: teil.stimme !== undefined ? teil.stimme : aktuell.stimme,
        };
        const s = neu.spielt, a = aktuell.spielt;
        if (s && a && s.brett === a.brett && s.block === a.block && s.kachel === a.kachel)
            neu.spielt = a;
        const w = neu.weiter, v = aktuell.weiter;
        if (w && v && w.frei === v.frei && w.titel === v.titel && w.los === v.los)
            neu.weiter = v;
        if (Object.keys(neu).every((k) => neu[k] === aktuell[k]))
            return;
        aktuell = neu;
        for (const fn of hoerer)
            fn();
    },
};
let sprecher = null;
/** The voice signs on here (0.6.5, S2) and off again with `null`. */
export function meldeSprecher(s) {
    sprecher = s;
}
/**
 * The agreement "gesprochen" (0.7, G3): resolves when the sentence of a step is said, and the
 * whiteboard waits for that before its next step. Without a voice, or when the voice fails, it is
 * the time the sentence takes to read (`lesezeit`, by the tempo). Never rejects; cut off by `ende`
 * it stays open.
 */
export function spricht(satz, ende) {
    const gelesen = () => new Promise((fertig) => {
        if (ende?.aborted)
            return;
        const t = setTimeout(fertig, lesezeit(satz, tempo.wert()));
        ende?.addEventListener("abort", () => clearTimeout(t));
    });
    return sprecher && satz ? sprecher(satz, ende).catch(gelesen) : gelesen();
}
