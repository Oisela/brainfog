import { zeitraumText } from "../tutor/gefuehrt/BudgetLink";
// The wording of the info field on "Heute". Everything is computed in the core; here only words.
// Being behind is one quiet phrase without a number (PLAN, "Heute").
/** How many appointments fit: the field stays a glance. */
export const MAX_TERMINE = 3;
/** "13. 11." */
export function kurzDatum(iso) {
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
    return m ? `${Number(m[2])}. ${Number(m[1])}.` : iso;
}
/** Null once the day is past: a count below zero means nothing. */
export function tageText(tage) {
    if (tage < 0)
        return null;
    if (tage === 0)
        return "heute";
    if (tage === 1)
        return "morgen";
    return `noch ${tage} Tage`;
}
export function planText(lage, start) {
    switch (lage) {
        case "startet":
            return start ? `Lernbeginn am ${kurzDatum(start)}` : null;
        case "im_plan":
            return "Im Plan";
        case "hinten":
            return "Etwas hinter dem Plan";
        case "fertig":
            return "Alles abgeschlossen";
        case null:
            return null;
    }
}
function dollar(wert, nachkomma) {
    return `${wert.toLocaleString("de-DE", { minimumFractionDigits: nachkomma, maximumFractionDigits: nachkomma })} $`;
}
/** "7,42 $ von 10 $ diesen Monat" */
export function guthabenText(b) {
    return `${dollar(b.rest_usd, 2)} von ${dollar(b.budget_usd, Number.isInteger(b.budget_usd) ? 0 : 2)}${zeitraumText(b.zeitraum)}`;
}
/** "8 bis 14°" */
export function spanneText(w) {
    return w.tief !== null && w.hoch !== null ? `${w.tief} bis ${w.hoch}°` : null;
}
/** "12°, bewölkt, 8 bis 14°" */
export function wetterText(w) {
    const spanne = spanneText(w);
    return `${w.grad}°, ${w.text}${spanne ? `, ${spanne}` : ""}`;
}
/** A quiet note on an older state; today's needs none. */
export function standText(tage) {
    if (tage === 0)
        return null;
    if (tage === 1)
        return "Stand von gestern";
    return `Stand von vor ${tage} Tagen`;
}
export function terminText(t) {
    return t.von ? `${t.von} ${t.titel}` : t.titel;
}
export function terminLage(termine) {
    const offen = termine.filter((t) => !t.vorbei);
    return {
        zeilen: offen.slice(0, MAX_TERMINE).map(terminText),
        weitere: Math.max(0, offen.length - MAX_TERMINE),
        leer: offen.length > 0 ? null : termine.length > 0 ? "Heute nichts mehr" : "Heute keine Termine",
    };
}
/** For screen readers, the scale says nothing by itself. */
export function skalaText(ziel) {
    const prozent = Math.round((ziel.anteil ?? 0) * 100);
    return `Zeitskala von ${kurzDatum(ziel.start ?? "")} bis ${kurzDatum(ziel.datum)}: ${prozent} Prozent der Zeit sind vorbei.`;
}
