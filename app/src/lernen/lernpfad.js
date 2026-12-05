/**
 * Where a click on a topic in "Fächer" leads: the learning path of exactly that topic. Tasks
 * (`rolle` uebung or altaufgabe) belong to the topic too but are opened one by one.
 */
export function lektionenZumThema(liste, thema, lektion) {
    if (lektion)
        return liste.filter((l) => l.id === lektion);
    return liste.filter((l) => l.thema === thema && !l.rolle);
}
/** The state of a lesson that was started and not finished yet; `null` otherwise. */
export function laufendeLektion(stand) {
    const phase = stand?.ansicht.phase;
    return stand && phase !== "bereit" && phase !== "beendet" ? stand : null;
}
const RANG = { C: 0, H: 1, A: 2 };
function hoehere(a, b) {
    return RANG[a] >= RANG[b] ? a : b;
}
/**
 * What "Lernen" does with a topic from "Fächer". A different running lesson is never ended
 * silently: the choice of the level says that starting ends it, and offers the way back.
 */
export function lernpfadSchritt(lektionen, stand, stufe) {
    if (lektionen.length !== 1)
        return { art: "liste" };
    const [l] = lektionen;
    const laufend = laufendeLektion(stand);
    if (laufend?.lektion === l.id)
        return { art: "laeuft" };
    // What the list says may be newer than the card; a click never goes below either.
    if (stufe && !laufend)
        return { art: "starte", id: l.id, stufe: hoehere(stufe, l.stufe) };
    return { art: "waehle", id: l.id };
}
