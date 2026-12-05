import { kapitelVon, themaNummer } from "../ansichten/faecher-darstellung";
export function istAufgabe(l) {
    return !!l.rolle;
}
/** "Übung", "Altaufgabe", or the role as written; nothing for a learning path. */
export function rollenWort(l) {
    if (!l.rolle)
        return null;
    if (l.rolle === "uebung")
        return "Übung";
    if (l.rolle === "altaufgabe")
        return "Altaufgabe";
    return l.rolle;
}
/** A topic's learning path first, then its tasks; otherwise the core's order (by title). */
function pfadeZuerst(a, b) {
    return Number(istAufgabe(a)) - Number(istAufgabe(b));
}
/**
 * Lessons by subject and chapter, in the order of the topics. Chapters without a lesson are
 * left out. A lesson whose topic is unknown goes to "Ohne Thema" of its subject, or to
 * "Weitere Lektionen" at the end when its subject is unknown too.
 */
export function gliedere(liste, faecher) {
    const zumThema = new Map();
    const bekannt = new Set();
    for (const f of faecher)
        for (const t of f.themen)
            bekannt.add(t.id);
    for (const l of liste) {
        if (l.thema && bekannt.has(l.thema))
            zumThema.set(l.thema, [...(zumThema.get(l.thema) ?? []), l]);
    }
    const lose = liste.filter((l) => !l.thema || !bekannt.has(l.thema));
    const faecherIds = new Set(faecher.map((f) => f.id));
    const gruppen = [];
    for (const f of faecher) {
        const kapitel = [];
        for (const k of kapitelVon(f.themen)) {
            const eintraege = k.themen.flatMap((t) => [...(zumThema.get(t.id) ?? [])].sort(pfadeZuerst).map((lektion) => ({ lektion, thema: t, nummer: themaNummer(t) })));
            if (eintraege.length > 0)
                kapitel.push({ schluessel: k.schluessel, nr: k.nr, titel: k.titel, eintraege });
        }
        const ohne = lose.filter((l) => l.fach === f.id);
        if (ohne.length > 0)
            kapitel.push(loseGruppe("ohne-thema", "Ohne Thema", ohne));
        if (kapitel.length > 0)
            gruppen.push({ id: f.id, titel: f.titel, kapitel });
    }
    const rest = lose.filter((l) => !l.fach || !faecherIds.has(l.fach));
    if (rest.length > 0) {
        const titel = gruppen.length > 0 ? "Weitere Lektionen" : "Lektionen";
        gruppen.push({ id: "weitere", titel, kapitel: [loseGruppe("weitere", titel, rest)] });
    }
    return gruppen;
}
function loseGruppe(schluessel, titel, liste) {
    return { schluessel, nr: null, titel, eintraege: liste.map((lektion) => ({ lektion, thema: null, nummer: "" })) };
}
/** Lower case, without accents, "ß" as "ss": "Wärme" is found with "warme". */
export function normalisiere(text) {
    return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ß/g, "ss");
}
/**
 * Whether a topic title only repeats the lesson title ("Tight Binding 1D-Kette" next to
 * "Tight Binding: 1D-Kette"): every word of it already stands in the lesson title.
 */
export function sagtNichtsNeues(thema, lektion) {
    const woerter = (t) => normalisiere(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const da = new Set(woerter(lektion));
    return woerter(thema).every((w) => da.has(w));
}
/**
 * Whether an entry matches the search: every word must appear in the lesson title, the topic
 * title, the topic number or the chapter title.
 */
export function passt(e, kapitel, suche) {
    const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
    if (woerter.length === 0)
        return true;
    const heu = normalisiere([e.lektion.titel, e.thema?.titel ?? "", e.nummer, kapitel.titel].join(" "));
    return woerter.every((w) => heu.includes(w));
}
/** The groups with only the matching entries; empty chapters and subjects disappear. */
export function filtere(gruppen, filter) {
    const artPasst = (l) => {
        if (filter.nurOffen && l.abgeschlossen)
            return false;
        switch (filter.art) {
            case "alle":
                return true;
            case "aufgaben":
                return istAufgabe(l);
            case "altaufgaben":
                return l.rolle === "altaufgabe";
            default:
                return !istAufgabe(l);
        }
    };
    return gruppen
        .map((f) => ({
        ...f,
        kapitel: f.kapitel
            .map((k) => ({ ...k, eintraege: k.eintraege.filter((e) => artPasst(e.lektion) && passt(e, k, filter.suche)) }))
            .filter((k) => k.eintraege.length > 0),
    }))
        .filter((f) => f.kapitel.length > 0);
}
/** The entries of a chapter by topic, in the order they come (they are built topic by topic). */
export function nachThema(eintraege) {
    const bloecke = [];
    for (const e of eintraege) {
        const id = e.thema?.id ?? null;
        let b = bloecke.find((x) => (x.thema?.id ?? null) === id);
        if (!b) {
            b = { thema: e.thema, nummer: e.nummer, pfade: [], aufgaben: [] };
            bloecke.push(b);
        }
        (istAufgabe(e.lektion) ? b.aufgaben : b.pfade).push(e);
    }
    return bloecke;
}
/** How many of the entries a learning session has reached the end of. */
export function erledigt(eintraege) {
    return eintraege.filter((e) => e.lektion.abgeschlossen).length;
}
export function anzahl(gruppen) {
    return gruppen.reduce((n, f) => n + f.kapitel.reduce((m, k) => m + k.eintraege.length, 0), 0);
}
