import { themaNummer } from "./faecher-darstellung";
/**
 * Applets grouped by the chapter of their first topic, in the order the core sorted them.
 * Chapter titles come from the subject's topics (`kapitelTitel`), else from the applet, else
 * "Kapitel n". Applets whose topics have no chapter follow as "Weitere Themen", applets tied to
 * the subject without a topic last, as "Ohne Thema".
 */
export function appletGruppen(applets, kapitelTitel = new Map()) {
    const gruppen = new Map();
    const ohne = { schluessel: "ohne", nr: null, titel: "Weitere Themen", applets: [] };
    const ohneThema = { schluessel: "ohne-thema", nr: null, titel: "Ohne Thema", applets: [] };
    for (const a of applets) {
        if (a.themen.length === 0) {
            ohneThema.applets.push(a);
            continue;
        }
        if (a.kapitel === null) {
            ohne.applets.push(a);
            continue;
        }
        const schluessel = String(a.kapitel);
        let g = gruppen.get(schluessel);
        if (!g) {
            g = { schluessel, nr: a.kapitel, titel: kapitelTitel.get(a.kapitel) ?? "", applets: [] };
            gruppen.set(schluessel, g);
        }
        if (!g.titel && a.kapitel_titel)
            g.titel = a.kapitel_titel;
        g.applets.push(a);
    }
    const liste = [...gruppen.values()].sort((a, b) => (a.nr ?? 0) - (b.nr ?? 0));
    for (const g of liste)
        if (!g.titel)
            g.titel = `Kapitel ${g.nr}`;
    return [...liste, ohne, ohneThema].filter((g) => g.applets.length > 0);
}
/** "2.3 Federpendel · 2.4 Schwebung" for the topics of an applet. */
export function appletThemen(a) {
    return a.themen
        .map((t) => {
        const nr = themaNummer(t);
        return nr ? `${nr} ${t.titel}` : t.titel;
    })
        .join(" · ");
}
