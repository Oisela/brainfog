import { invoke } from "@tauri-apps/api/core";
/** Words of the text, also without the references section; counted in the core (0.8.30, K1). */
export function schreibenZaehlen(text) {
    return invoke("schreiben_zaehlen", { text });
}
/** `cursor`: the word being written is not judged or marked; `null` checks everything (confirming). */
export function schreibenMarken(text, cursor, idle, ss, saetze = false) {
    return invoke("schreiben_marken", { text, cursor, idle, ss, saetze });
}
/** One round: the unknown words (`woerter`) and the finished sentences (`saetze`) go to the AI, the answers are kept in the app until the next marks. */
export function schreibenKi(text, cursor, idle, saetze, woerter) {
    return invoke("schreiben_ki", { text, cursor, idle, saetze, woerter });
}
/** The own words of this vault, sorted. */
export function schreibenEigeneWoerter() {
    return invoke("schreiben_eigene_woerter");
}
/** „Das Wort stimmt“ (`an`) or taking it out of the own words again. */
export function schreibenEigenesWort(wort, an) {
    return invoke("schreiben_eigenes_wort", { wort, an });
}
/** The mark the jump key selects, seen from `von`; `nochmal`: the key again without typing. */
export function schreibenSprung(marken, von, nochmal) {
    return invoke("schreiben_sprung", { marken, von, nochmal });
}
/** „Überdenken“: the whole text goes to the AI, only on his click. `id` is the text. */
export function schreibenUeberdenken(id, text) {
    return invoke("schreiben_ueberdenken", { id, text });
}
export function schreibenUeberdachtLogge(id, z) {
    return invoke("schreiben_ueberdacht_logge", {
        id,
        anmerkungen: z.anmerkungen,
        vorschlaege: z.vorschlaege,
        angenommen: z.angenommen,
        abgelehnt: z.abgelehnt,
        selbstGeloest: z.selbstGeloest,
    });
}
/** After a sentence moved: which places start a sentence that leans on the one before it (the core's fixed list). */
export function schreibenAnschluss(text, stellen) {
    return invoke("schreiben_anschluss", { text, stellen });
}
/** The assignment of a text with the count and where every point stands; `null` without one. */
export function schreibenAuftrag(text) {
    return invoke("schreiben_auftrag", { text });
}
/** `stand` is the one read before (`null` for a new assignment); a changed file is not overwritten. */
export function schreibenAuftragSpeichern(text, inhalt, stand) {
    return invoke("schreiben_auftrag_speichern", { text, inhalt, stand });
}
/** The points and limits of the assignment of `von` become a new assignment of `zu`. */
export function schreibenAuftragUebernehmen(von, zu) {
    return invoke("schreiben_auftrag_uebernehmen", { von, zu });
}
/** The IDs of the texts that have an assignment. */
export function schreibenAuftragTexte() {
    return invoke("schreiben_auftrag_texte");
}
export function schreibenPunkteVorschlagen(aufgabe) {
    return invoke("schreiben_punkte_vorschlagen", { aufgabe });
}
/** The words to practise, from the log: most frequent first. */
export function schreibenUeben() {
    return invoke("schreiben_ueben");
}
/** A misspelling that was repaired: it feeds the list „Üben“. */
export function schreibenFehler(notiz, falsch, richtig, versuche, loesungGezeigt) {
    return invoke("schreiben_fehler", { notiz, falsch, richtig, versuche, loesungGezeigt });
}
