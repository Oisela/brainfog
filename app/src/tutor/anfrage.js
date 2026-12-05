const hoerer = new Set();
const beobachter = new Set();
function melde() {
    for (const b of beobachter)
        b();
}
/** Whether a tutor sidebar or panel is currently listening for questions. */
export function tutorHoertZu() {
    return hoerer.size > 0;
}
export function beobachteTutorAnfragen(b) {
    beobachter.add(b);
    return () => {
        beobachter.delete(b);
    };
}
/**
 * Sends a question for marked text to the active tutor sidebar.
 * Returns true if a sidebar handled it.
 */
export function sendeAnTutor(a) {
    if (hoerer.size === 0)
        return false;
    for (const h of hoerer)
        h(a);
    return true;
}
export function hoereTutorAnfragen(h) {
    hoerer.add(h);
    melde();
    return () => {
        hoerer.delete(h);
        melde();
    };
}
const vorlagen = new Set();
/** Puts a question into the field of Hans' bar without sending it (the suggestions on the page). */
export function legeVor(text, kennung) {
    for (const h of vorlagen)
        h(text, kennung);
}
export function hoereVorlagen(h) {
    vorlagen.add(h);
    return () => {
        vorlagen.delete(h);
    };
}
/** Formats the question for the tutor. */
export function frageAusAuswahl(aktion, text) {
    const zitat = text.trim();
    if (aktion === "weiter")
        return zitat;
    return aktion === "erklaeren"
        ? `Erkläre: „${zitat}“`
        : `Übersetze ins Deutsche (bzw. ins Englische, wenn schon deutsch): „${zitat}“`;
}
/** For tests only. */
export function setzeTutorAnfragenZurueck() {
    hoerer.clear();
    beobachter.clear();
    vorlagen.clear();
}
