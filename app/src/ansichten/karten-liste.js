import { normalisiere } from "../lernen/liste";
/** Value of the topic choice for all topics. */
export const ALLE_THEMEN = "";
const ARTEN = {
    mc: "MC",
    formel: "Formel",
    begriff: "Begriff",
    groessenordnung: "Größenordnung",
    verwechslung: "Verwechslung",
    fallen: "Fallen",
    variante: "Variante",
    ansatz: "Ansatz",
};
export function artText(art) {
    return ARTEN[art] ?? art;
}
/** The topics of the list in its order, each once. */
export function themenVon(zeilen) {
    const gesehen = new Map();
    for (const z of zeilen) {
        if (z.thema && !gesehen.has(z.thema))
            gesehen.set(z.thema, z.thema_titel ?? "Ohne Titel");
    }
    return [...gesehen].map(([id, titel]) => ({ id, titel }));
}
/** Every word has to appear in the card or its topic, in any order, case and umlauts aside. */
export function filtere(zeilen, suche, thema) {
    const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
    return zeilen.filter((z) => {
        if (thema !== ALLE_THEMEN && z.thema !== thema)
            return false;
        const text = normalisiere(`${z.frage} ${z.suchtext} ${z.thema_titel ?? ""}`);
        return woerter.every((w) => text.includes(w));
    });
}
const TAG_MS = 24 * 60 * 60 * 1000;
function tage(von, bis) {
    return Math.round((Date.parse(bis) - Date.parse(von)) / TAG_MS);
}
/** "heute fällig · wackelig", "in 3 Tagen", "neu"; `null` for what is never asked (0.8.20, S5). */
export function standText(z, heute) {
    if (z.art === "fallen" || z.gesperrt)
        return null;
    const wann = z.faellig_am === null ? "neu" : z.faellig_am <= heute ? "heute fällig" : tage(heute, z.faellig_am) === 1 ? "morgen" : `in ${tage(heute, z.faellig_am)} Tagen`;
    return z.wackelig ? `${wann} · wackelig` : wann;
}
/** Cards due today or earlier; locked cards never come, so they never count. */
export function faelligHeute(zeilen, heute) {
    return zeilen.filter((z) => !z.gesperrt && z.faellig_am !== null && z.faellig_am <= heute).length;
}
