import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Markdown } from "../markdown/Markdown";
import { artWort, baumZeilen, BEHERRSCHUNG, belegWort, BELEG_ART, KOENNEN, prozent, tagKurz } from "./darstellung";
import { ThemaInfo } from "./SternbildTafel";
/** A status mark before the title: the level can be read in the lists too. */
function KnotenZeile({ id, alle, onWaehle }) {
    const k = alle.get(id);
    if (!k)
        return null;
    const b = KOENNEN[k.stand.koennen];
    return (_jsxs("button", { className: "verweis gd-knoten", onClick: () => onWaehle(id), title: `${k.titel} · ${b.wort}`, children: [_jsx("span", { className: `status ${b.status}`, "aria-label": b.wort }), _jsx("span", { children: k.titel })] }));
}
function verweisText(v) {
    switch (v.art) {
        case "schritt":
            return v.schritt_titel || v.schritt;
        case "lektion":
            return v.lektion_titel;
        case "seite":
            return `${v.titel ?? "Quelle"}, S. ${v.seite}`;
        case "herkunft":
            return v.text;
    }
}
function Verweis({ v, onSpringe }) {
    if (v.art === "herkunft")
        return _jsxs("span", { className: "gedaempft klein", children: ["Herkunft: ", v.text] });
    if (v.art === "seite" && !v.datei) {
        return (_jsxs("span", { children: [verweisText(v), " ", _jsx("span", { className: "gedaempft klein", children: "(Datei nicht auf diesem Ger\u00E4t)" })] }));
    }
    return (_jsxs(_Fragment, { children: [_jsx("button", { className: "verweis", onClick: () => onSpringe(v), children: verweisText(v) }), v.art === "schritt" && _jsxs("span", { className: "gedaempft klein", children: [" in ", v.lektion_titel] })] }));
}
/** A bar instead of a bare number: strength is a feel, not a grade. */
function Balken({ wert, wort }) {
    return (_jsx("span", { className: "gd-balken", role: "img", "aria-label": `${wort}: ${prozent(wert)} von 100`, children: _jsx("span", { style: { width: `${prozent(wert)}%` } }) }));
}
function StandZeile({ k }) {
    const { stand } = k;
    const zuwachs = prozent(stand.staerke) - prozent(stand.vor_einer_woche);
    if (stand.belege === 0)
        return _jsx("p", { className: "gedaempft klein gd-zahlen", children: "Noch nichts dazu in den Logs." });
    const tage = stand.tage === 1 ? "einem Tag" : `${stand.tage} Tagen`;
    return (_jsxs("p", { className: "gedaempft klein gd-zahlen", children: [stand.belege === 1 ? "1 Beleg" : `${stand.belege} Belege`, " an ", tage, stand.zuletzt && `, zuletzt ${tagKurz(stand.zuletzt)}`, zuwachs !== 0 && ` · ${zuwachs > 0 ? "+" : "−"}${Math.abs(zuwachs)} seit letzter Woche`] }));
}
function BelegZeile({ b }) {
    return (_jsxs(_Fragment, { children: [_jsxs("span", { className: "gd-beleg-kopf gedaempft klein", children: [tagKurz(b.tag), " \u00B7 ", BELEG_ART[b.art], " \u00B7 ", belegWort(b.wert), b.gewicht < 1 && " · indirekt"] }), _jsx("span", { children: b.titel })] }));
}
/** Right of the graph: what a node says, how firmly it sits, what it rests on, where to learn it. */
export function GehirnDetails({ knoten: k, ort, alle, kanten, themaStand, eintraege = [], themenWahlFuer, onThemaAendern, themaFehler, fehler, onWaehle, onSpringe, onNotiz, onSchliesse, }) {
    const b = BEHERRSCHUNG[k.beherrschung];
    const stand = KOENNEN[k.stand.koennen];
    const zeilen = baumZeilen(k.voraussetzungen);
    return (_jsxs("aside", { className: "gehirn-details", "aria-label": "Knoten", "data-testid": "gehirn-details", children: [_jsxs("header", { className: "gd-kopf", children: [_jsx("span", { className: "etikett", children: artWort(k.art) }), _jsx("button", { onClick: onSchliesse, title: "Schlie\u00DFen (Esc)", "aria-label": "Details schlie\u00DFen", children: "Schlie\u00DFen" })] }), _jsx("h2", { children: k.titel }), _jsxs("p", { className: "gd-stand", children: [_jsx("span", { className: `status ${stand.status}`, children: stand.wort }), _jsx(Balken, { wert: k.stand.staerke, wort: "St\u00E4rke" }), ort && _jsx("span", { className: "gedaempft klein", children: ort })] }), _jsx(StandZeile, { k: k }), (themaStand || eintraege.length > 0) && (_jsx(ThemaInfo, { themaStand: themaStand, eintraege: eintraege, themenWahlFuer: themenWahlFuer, onThemaAendern: onThemaAendern, fehler: themaFehler })), _jsxs("p", { className: "gedaempft klein gd-zahlen", children: ["Stufe im Lernpfad: ", b.wort] }), k.aussage && (_jsx("div", { className: "gd-aussage", children: _jsx(Markdown, { text: k.aussage }) })), k.aliase.length > 0 && _jsxs("p", { className: "gedaempft klein", children: ["Auch: ", k.aliase.join(" · ")] }), k.stand.herkunft.length > 0 && (_jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Woher der Stand kommt" }), _jsx("ul", { className: "gd-liste gd-belege", children: k.stand.herkunft.map((h, i) => (_jsx("li", { children: _jsx(BelegZeile, { b: h }) }, i))) })] })), kanten.length > 0 && (_jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Verbindungen" }), _jsx("ul", { className: "gd-liste", children: kanten.map((l) => {
                            const andere = l.von === k.id ? l.nach : l.von;
                            return (_jsxs("li", { className: "gd-verbindung", children: [_jsx(KnotenZeile, { id: andere, alle: alle, onWaehle: onWaehle }), _jsx(Balken, { wert: l.staerke, wort: "Verbindung" })] }, `${l.von}|${l.nach}|${l.art}`));
                        }) })] })), _jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Lernen und nachschlagen" }), k.verweise.length === 0 ? (_jsx("p", { className: "gedaempft klein", children: "Noch keine Lektion lehrt diesen Knoten." })) : (_jsx("ul", { className: "gd-liste", children: k.verweise.map((v, i) => (_jsx("li", { children: _jsx(Verweis, { v: v, onSpringe: onSpringe }) }, i))) })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }), k.notizen.length > 0 && (_jsxs("section", { "data-testid": "gd-notizen", children: [_jsx("h3", { className: "etikett", children: "Deine Notizen dazu" }), _jsx("ul", { className: "gd-liste", children: k.notizen.map((n) => (_jsx("li", { children: _jsx("button", { className: "verweis", onClick: () => onNotiz(n.id), children: n.titel || "Ohne Titel" }) }, n.id))) })] })), _jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Was brauche ich daf\u00FCr?" }), zeilen.length === 0 ? (_jsx("p", { className: "gedaempft klein", children: "Nichts, das ist eine Grundlage." })) : (_jsx("ul", { className: "gd-liste", children: zeilen.map((z, i) => (_jsxs("li", { style: { paddingLeft: `calc(${z.ebene - 1} * var(--s3))` }, children: [z.oder && _jsx("span", { className: "gedaempft klein gd-oder", children: "oder" }), z.schon_genannt ? (_jsxs("span", { className: "gd-genannt", children: [_jsx(KnotenZeile, { id: z.knoten, alle: alle, onWaehle: onWaehle }), _jsx("span", { className: "gedaempft klein", children: "schon genannt" })] })) : (_jsx(KnotenZeile, { id: z.knoten, alle: alle, onWaehle: onWaehle }))] }, i))) }))] }), _jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Was h\u00E4ngt daran?" }), k.haengt_an.length === 0 ? (_jsx("p", { className: "gedaempft klein", children: "Noch nichts baut darauf auf." })) : (_jsx("ul", { className: "gd-liste", children: k.haengt_an.map((id) => (_jsx("li", { children: _jsx(KnotenZeile, { id: id, alle: alle, onWaehle: onWaehle }) }, id))) }))] }), k.verwechselbar.length > 0 && (_jsxs("section", { children: [_jsx("h3", { className: "etikett", children: "Verwechselbar mit" }), _jsx("ul", { className: "gd-liste", children: k.verwechselbar.map((id) => (_jsx("li", { children: _jsx(KnotenZeile, { id: id, alle: alle, onWaehle: onWaehle }) }, id))) })] }))] }));
}
