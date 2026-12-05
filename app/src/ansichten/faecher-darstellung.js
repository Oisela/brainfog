// Presentation helpers only: they turn numbers that `lern-core` already computed into
// widths and wording. No rule about stages or dates belongs here.
/** The sentence for a topic that moved up. Never "gelernt". */
export function wirkungSatz(titel, nach) {
    return `Thema ${titel} rückt auf ${nach}`;
}
/** Index after pressing arrow up (-1) or down (+1); stays at the ends instead of wrapping. */
export function naechsterIndex(aktuell, richtung, anzahl) {
    if (anzahl <= 0)
        return 0;
    return Math.min(anzahl - 1, Math.max(0, aktuell + richtung));
}
export function stufenKlasse(stufe) {
    switch (stufe) {
        case "C":
            return "c";
        case "H":
            return "h";
        case "A?":
            return "av";
        case "A":
            return "a";
        default:
            return "offen";
    }
}
/** Letter inside a stage mark; open topics show a dash, so the mark never depends on color. */
export function stufenZeichen(stufe) {
    return stufe ?? "–";
}
const STUFEN_WORTE = {
    offen: "noch offen",
    c: "C: einmal mit Erklärung durchgegangen",
    h: "H: mit Hilfe gelöst",
    av: "A?: allein gelöst, Belastungsprobe steht noch aus",
    a: "A: allein gelöst",
};
export function stufenWort(stufe) {
    return STUFEN_WORTE[stufenKlasse(stufe)];
}
/** "2.3" with a chapter, the plain number without one, "" with neither. */
export function themaNummer(t) {
    if (t.kapitel !== null && t.nr)
        return `${t.kapitel}.${t.nr}`;
    return t.nr ?? "";
}
/**
 * Topics grouped by chapter, in the order the core sorted them. The title comes from the first
 * topic that names one. Topics without a chapter number go last, as "Weitere Themen".
 */
export function kapitelVon(themen) {
    const nachNr = new Map();
    const ohne = [];
    for (const t of themen) {
        if (t.kapitel === null) {
            ohne.push(t);
            continue;
        }
        let k = nachNr.get(t.kapitel);
        if (!k) {
            k = { schluessel: String(t.kapitel), nr: t.kapitel, titel: "", themen: [] };
            nachNr.set(t.kapitel, k);
        }
        if (!k.titel && t.kapitel_titel)
            k.titel = t.kapitel_titel;
        k.themen.push(t);
    }
    const liste = [...nachNr.values()].sort((a, b) => (a.nr ?? 0) - (b.nr ?? 0));
    for (const k of liste)
        if (!k.titel)
            k.titel = `Kapitel ${k.nr}`;
    if (ohne.length > 0) {
        liste.push({ schluessel: "ohne", nr: null, titel: liste.length > 0 ? "Weitere Themen" : "Themen", themen: ohne });
    }
    return liste;
}
export function themenStand(themen) {
    const s = { a: 0, av: 0, h: 0, c: 0, offen: 0, gesamt: themen.length };
    for (const t of themen)
        s[stufenKlasse(t.stufe)] += 1;
    return s;
}
/**
 * The topic to learn next: the first one in chapter order that is not on A yet. One clear rule
 * instead of a guess; `null` when everything stands on A (or there is nothing).
 */
export function naechstesThema(themen) {
    return themen.find((t) => t.stufe !== "A") ?? null;
}
const WOCHENTAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
/** "Fr 13. 11. 2026" from an ISO date; the input as is when it is no date. */
export function datumText(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m)
        return iso;
    const [, j, mo, t] = m;
    const tag = new Date(Date.UTC(Number(j), Number(mo) - 1, Number(t))).getUTCDay();
    return `${WOCHENTAGE[tag]} ${Number(t)}. ${Number(mo)}. ${j}`;
}
/**
 * Whether a subject has any progress in the logs. Without it the app shows no stage colors at
 * all (council 29. 10.: until the E4 exam the Lernzentrale keeps the stages), so an empty log
 * never looks like "everything is open".
 */
export function hatFortschritt(themen) {
    return themen.some((t) => {
        const v = t.verteilung;
        return t.stufe !== null || v.c + v.h + v.a_vorlaeufig + v.a > 0;
    });
}
/**
 * The one learning path "Heute" offers: the next topic of the subject whose exam comes first.
 * The core already sorts subjects that way (upcoming exams by date, then undated, then past),
 * so this takes the first subject that still has a topic to do.
 */
export function heutigesZiel(faecher) {
    for (const fach of faecher) {
        const thema = naechstesThema(fach.themen);
        if (thema)
            return { fach, thema };
    }
    return null;
}
/**
 * Topics no past exam asked about. A sub-task names topics by ID or by title (as text, see
 * FORMAT.md `themen`), so both count; case and surrounding blanks do not matter.
 */
export function nieGefragt(themen, gefragt) {
    const n = (x) => x.trim().toLowerCase();
    const menge = new Set(gefragt.map(n));
    return themen.filter((t) => !menge.has(n(t.id)) && !menge.has(n(t.titel)));
}
