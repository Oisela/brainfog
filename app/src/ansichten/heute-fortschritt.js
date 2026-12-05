import { kapitelVon } from "./faecher-darstellung";
import { normalisiere } from "../lernen/liste";
/**
 * Learning paths of a subject per chapter and how many of them the core reports as worked on.
 * A learning path is a lesson of the topic without `rolle` (tasks are counted elsewhere).
 * Chapters without a path are left out, so the bar never shows an empty slot for them.
 */
export function pruefungsFortschritt(themen, lektionen) {
    const pfadeZu = new Map();
    for (const l of lektionen) {
        if (!l.thema || l.rolle)
            continue;
        pfadeZu.set(l.thema, [...(pfadeZu.get(l.thema) ?? []), l]);
    }
    const kapitel = [];
    for (const k of kapitelVon(themen)) {
        const pfade = k.themen.flatMap((t) => pfadeZu.get(t.id) ?? []);
        if (pfade.length === 0)
            continue;
        kapitel.push({
            schluessel: k.schluessel,
            nr: k.nr,
            titel: k.titel,
            pfade: pfade.length,
            bearbeitet: pfade.filter((l) => l.begonnen).length,
        });
    }
    return {
        kapitel,
        pfade: kapitel.reduce((n, k) => n + k.pfade, 0),
        bearbeitet: kapitel.reduce((n, k) => n + k.bearbeitet, 0),
    };
}
/** "7 von 27 Lernpfaden bearbeitet"; before the first one only the total, never what is left. */
export function fortschrittText(p) {
    if (p.pfade === 0)
        return "Noch keine Lernpfade.";
    if (p.bearbeitet === 0)
        return p.pfade === 1 ? "1 Lernpfad" : `${p.pfade} Lernpfade`;
    return `${p.bearbeitet} von ${p.pfade} ${p.pfade === 1 ? "Lernpfad" : "Lernpfaden"} bearbeitet`;
}
/** Tooltip and screen-reader text of one chapter segment. */
export function kapitelText(k) {
    // kapitelVon names a chapter without title "Kapitel n" already.
    const name = k.nr !== null && k.titel !== `Kapitel ${k.nr}` ? `Kapitel ${k.nr}, ${k.titel}` : k.titel;
    return `${name}: ${fortschrittText(k)}`;
}
/**
 * Whether "Stattdessen <topic>" offers something else than the main button. It does not when the
 * lesson that continues belongs to that very topic (or, without the lesson list, has its title).
 */
export function stattdessenAnders(zielThema, weiter, lektionen) {
    if (!weiter)
        return true;
    const lektion = lektionen?.find((l) => l.id === weiter.lektion);
    if (lektion)
        return lektion.thema !== zielThema.id;
    return normalisiere(weiter.titel).trim() !== normalisiere(zielThema.titel).trim();
}
