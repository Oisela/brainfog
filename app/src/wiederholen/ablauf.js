/** A card rated „Wusste ich nicht“ comes back this often within a round, then it waits for the next one. */
export const MAX_RUECKKEHR = 2;
function startPhase(k) {
    return k?.stichworte_zuerst ? "stichworte" : "frage";
}
export function neueRunde(karten) {
    return { schlange: karten, rueckkehr: {}, phase: startPhase(karten[0]) };
}
/**
 * The current card is done with this grade; 1 sends it to the back of the round, as `ersatz` if
 * the core says it comes in another form from now on.
 */
export function nachNote(r, note, ersatz) {
    const [karte, ...rest] = r.schlange;
    if (!karte)
        return r;
    const zurueck = r.rueckkehr[karte.id] ?? 0;
    const nochmal = note === 1 && zurueck < MAX_RUECKKEHR;
    const schlange = nochmal ? [...rest, ersatz ?? karte] : rest;
    return {
        schlange,
        rueckkehr: nochmal ? { ...r.rueckkehr, [karte.id]: zurueck + 1 } : r.rueckkehr,
        phase: startPhase(schlange[0]),
    };
}
/** Keyboard first: Esc ends without penalty, space moves on, 1/2/3 rate, E opens the card to edit. */
export function rundenTaste(t, k) {
    if (t.repeat)
        return null;
    const strg = t.ctrlKey || t.metaKey;
    if (t.key === "Escape" && !strg && !t.altKey && !t.shiftKey)
        return { art: "ende" };
    if (strg)
        return null;
    if (t.altKey)
        return k.phase === "stichworte" && t.key.toLowerCase() === "w" ? { art: "weiss_nicht" } : null;
    if (k.imTextfeld || t.shiftKey)
        return null;
    if (t.key.toLowerCase() === "e")
        return { art: "bearbeiten" };
    if (k.phase === "antwort")
        return /^[123]$/.test(t.key) ? { art: "note", note: Number(t.key) } : null;
    if (k.phase === "optionen" && /^[1-9]$/.test(t.key))
        return { art: "option", nr: Number(t.key) - 1 };
    const weiter = (t.key === " " || t.key === "Enter") && !k.aufBedienelement;
    return weiter && k.phase !== "stichworte" ? { art: "weiter" } : null;
}
/** Toggles an option; with a single right answer a new choice replaces the old one. */
export function waehle(gewaehlt, index, mehrfach) {
    if (gewaehlt.includes(index))
        return gewaehlt.filter((i) => i !== index);
    return mehrfach ? [...gewaehlt, index] : [index];
}
function dauer(tage) {
    if (tage < 7)
        return `${tage} Tage`;
    if (tage < 11)
        return "eine Woche";
    if (tage < 26)
        return `${Math.round(tage / 7)} Wochen`;
    if (tage < 45)
        return "einen Monat";
    return `${Math.round(tage / 30)} Monate`;
}
/** The one sentence after a round: an effect, never „gelernt“, no count, no score. */
export function wirkungSatz(w) {
    return w.haelt_tage <= 1 ? "Das hält bis morgen." : `Das hält jetzt rund ${dauer(w.haelt_tage)}.`;
}
