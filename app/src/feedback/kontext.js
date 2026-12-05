/** An answer can be long (a derivation); a feedback file needs only the beginning. */
export const EINGABE_MAX = 500;
const LEER = {
    ansicht: "",
    lektion: null,
    schritt: null,
    stufe: null,
    letzte_eingabe: null,
};
/** Keys that only make sense inside a lesson; they are cleared together. */
const LEKTION_KEYS = ["lektion", "schritt", "stufe", "letzte_eingabe"];
export function kuerzeEingabe(text) {
    const zeichen = Array.from(text);
    return zeichen.length <= EINGABE_MAX ? text : zeichen.slice(0, EINGABE_MAX).join("") + "…";
}
/**
 * Pure merge: `undefined` leaves a field as it is, `null` (or an empty string) clears it.
 * Returns a new object, the input is never changed.
 */
export function mische(alt, teil) {
    const neu = { ...alt };
    if (teil.ansicht !== undefined)
        neu.ansicht = teil.ansicht;
    for (const key of LEKTION_KEYS) {
        const wert = teil[key];
        if (wert === undefined)
            continue;
        neu[key] = wert === null || wert === "" ? null : key === "letzte_eingabe" ? kuerzeEingabe(wert) : wert;
    }
    return neu;
}
/** Leaving a lesson: nothing of it may leak into feedback written elsewhere. */
export function ohneLektion(k) {
    return { ...k, lektion: null, schritt: null, stufe: null, letzte_eingabe: null };
}
let aktuell = { ...LEER };
const hoerer = new Set();
/** Where the learner is changed (view, lesson or step): the voice feedback traces that. */
function setzeAktuell(neu) {
    const wechsel = neu.ansicht !== aktuell.ansicht || neu.lektion !== aktuell.lektion || neu.schritt !== aktuell.schritt;
    aktuell = neu;
    if (wechsel)
        hoerer.forEach((h) => h({ ...neu }));
}
export function setzeKontext(teil) {
    setzeAktuell(mische(aktuell, teil));
}
export function loescheLektionKontext() {
    setzeAktuell(ohneLektion(aktuell));
}
/** Hears every change of view, lesson or step (not of the last input: that is typed text). */
export function beobachteOrt(h) {
    hoerer.add(h);
    return () => hoerer.delete(h);
}
/** A copy, so callers cannot change the store by accident. */
export function leseKontext() {
    return { ...aktuell };
}
/**
 * Which context belongs to the draft being written. A draft keeps the context of the
 * place where it was started, even if the learner changes lesson before sending it.
 * A new draft (empty text) always starts with the current context.
 */
export function entwurfKontext(gemerkt, text, jetzt) {
    if (text.trim() === "")
        return jetzt;
    return gemerkt ?? jetzt;
}
/** For tests only. */
export function setzeKontextZurueck() {
    aktuell = { ...LEER };
}
