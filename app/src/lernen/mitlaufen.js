export function marke(s) {
    if (!s)
        return null;
    return { id: s.id, hinweise: s.hinweise.length, loesung: s.loesung !== null, erklaerung: s.erklaerung !== null };
}
/** What newly appeared in the current step, or `null` if nothing needs to come into view. */
export function mitlaufZiel(vorher, jetzt) {
    if (!jetzt)
        return null;
    if (!vorher || vorher.id !== jetzt.id)
        return "schritt";
    if (jetzt.loesung && !vorher.loesung)
        return "loesung";
    if (jetzt.hinweise > vorher.hinweise)
        return "hinweis";
    if (jetzt.erklaerung && !vorher.erklaerung)
        return "erklaerung";
    return null;
}
/** Breathing room between the target and the edge of the column. */
const RAND = 16;
/**
 * New `scrollTop` of the column (`spalte`, viewport coordinates) so that `el` is in view, or
 * `null` if it may stay. "anfang": the top of `el` goes to the top (a new step starts there).
 * "sichtbar": as little movement as possible (a new hint keeps its question in view where it
 * fits); a block taller than the column shows its beginning.
 */
export function neueScrollPosition(spalte, el, scrollTop, art) {
    let ziel;
    const hoehe = spalte.bottom - spalte.top;
    if (art === "anfang" || el.bottom - el.top > hoehe - 2 * RAND) {
        ziel = scrollTop + el.top - spalte.top - RAND;
    }
    else if (el.bottom > spalte.bottom) {
        ziel = scrollTop + el.bottom - spalte.bottom + RAND;
    }
    else if (el.top < spalte.top) {
        ziel = scrollTop + el.top - spalte.top - RAND;
    }
    else {
        return null;
    }
    ziel = Math.max(0, Math.round(ziel));
    return ziel === Math.round(scrollTop) ? null : ziel;
}
/**
 * Scrolls `spalte` to what appeared in step `id`. Only the column itself scrolls (not the
 * window, as `scrollIntoView` would). With reduced motion it jumps instead of gliding.
 */
export function bringeInSicht(spalte, id, ziel, ruhig) {
    const artikel = [...spalte.querySelectorAll("[data-schritt]")].find((a) => a.dataset.schritt === id);
    if (!artikel)
        return;
    let el = artikel;
    if (ziel === "hinweis")
        el = artikel.querySelector(".schritt-hinweise > li:last-child");
    else if (ziel === "loesung")
        el = artikel.querySelector(".schritt-loesung");
    if (!el)
        el = artikel;
    const top = neueScrollPosition(spalte.getBoundingClientRect(), el.getBoundingClientRect(), spalte.scrollTop, ziel === "schritt" ? "anfang" : "sichtbar");
    if (top !== null)
        spalte.scrollTo({ top, behavior: ruhig ? "auto" : "smooth" });
}
