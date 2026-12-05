const hoerer = new Set();
const beobachter = new Set();
let offen = false;
function melde() {
    beobachter.forEach((b) => b());
}
/** Returns false when no dialog listens (no vault open yet). */
export function fordereFeedbackAn(a = {}) {
    if (hoerer.size === 0)
        return false;
    hoerer.forEach((h) => h(a));
    return true;
}
export function hoereFeedbackAnfragen(h) {
    hoerer.add(h);
    melde();
    return () => {
        hoerer.delete(h);
        melde();
    };
}
/** The dialog or the marking layer is showing; the buttons step aside then. */
export function setzeFeedbackOffen(wert) {
    if (offen === wert)
        return;
    offen = wert;
    melde();
}
let lage = { bereit: false, offen: false };
/** Snapshot for `useSyncExternalStore`: the same object until something changes. */
export function feedbackLage() {
    const bereit = hoerer.size > 0;
    if (lage.bereit !== bereit || lage.offen !== offen)
        lage = { bereit, offen };
    return lage;
}
export function beobachteFeedback(b) {
    beobachter.add(b);
    return () => beobachter.delete(b);
}
/** For tests only. */
export function setzeAnfragenZurueck() {
    hoerer.clear();
    offen = false;
    lage = { bereit: false, offen: false };
    melde();
}
