/** `81` means one page, anything with a dash several; a word stays as it is written. */
export function seitenText(seiten) {
    if (!/^\d/.test(seiten))
        return seiten;
    return `S. ${seiten.replace(/\s*-\s*/, "–")}`;
}
/** Pages and minutes, as far as the section says. */
export function umfangText(a) {
    return [a.seiten && seitenText(a.seiten), a.minuten !== null && `${a.minuten} min`].filter(Boolean).join(" · ");
}
export function artSymbol(a) {
    return a.art === "video" ? "weiter" : "lernen";
}
/** „3 von 12 · 95 min offen“: what is required. Optional sections do not count. */
export function standText(p) {
    const pflicht = p.abschnitte.filter((a) => !a.optional);
    const fertig = pflicht.filter((a) => a.gelesen).length;
    const rest = p.minuten_offen > 0 ? ` · ${p.minuten_offen} min offen` : "";
    return `${fertig} von ${pflicht.length}${rest}`;
}
