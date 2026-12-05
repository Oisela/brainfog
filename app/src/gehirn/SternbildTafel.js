import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { datumText } from "../ansichten/pruefungen-darstellung";
import { Formeltext } from "../markdown/Formeltext";
import { useNavigation } from "../layout/navigation";
import { KOENNEN, prozent, STERN_FARBE, themaSternFarbe, wertAnteil, wertText } from "./darstellung";
import { useSprung } from "./sprung";
import { sprungText, sprungZiele, zuletztWort } from "./sternbild-regeln";
/** The panel stays a glance: the strongest lines, the rest behind a number. */
const ZEILEN = 5;
const LEER_WERT = { allein: 0, mit_hilfe: 0, gesamt: 0, staerke: 0, zuletzt: null };
/** One skill dimension ("Anfang allein" or "Durchgerechnet") as a conic-gradient ring + text. */
export function WertKreis({ titel, wert }) {
    const anteil = wertAnteil(wert);
    const voll = wert.gesamt > 0 && anteil === 100;
    const farbe = wert.gesamt === 0 ? "offen" : wert.allein >= wert.mit_hilfe && wert.allein > 0 ? "allein" : "gefuehrt";
    return (_jsxs("div", { className: "sb-wert", "data-testid": `wert-${titel.toLowerCase().replace(/\s+/g, "-")}`, children: [_jsx("span", { className: `sb-kreis sb-kreis-${farbe}${voll ? " voll" : ""}`, style: { "--p": anteil }, role: "img", "aria-label": `${titel}: ${wertText(wert)}`, children: voll ? "✓" : null }), _jsxs("span", { children: [titel, " \u00B7 ", _jsx("b", { children: wertText(wert) })] })] }));
}
/** Shared topic block: two circles, evidence count, "Gelernt mit" (+ 1-click topic change), "Was bei dir wirkt". */
export function ThemaInfo({ themaStand, extraBelege = 0, eintraege, verweiseTexte = [], themenWahlFuer, onThemaAendern, fehler, }) {
    const anfang = themaStand?.anfang ?? LEER_WERT;
    const durchgerechnet = themaStand?.durchgerechnet ?? LEER_WERT;
    const belege = anfang.gesamt + durchgerechnet.gesamt + extraBelege;
    const wirkt = themaStand?.wirkt.arten ?? [];
    const gelernt = eintraege.length > 0 || verweiseTexte.length > 0;
    return (_jsxs("div", { className: "sb-thema-info", "data-testid": "thema-info", children: [_jsxs("div", { className: "sb-werte", children: [_jsx(WertKreis, { titel: "Anfang allein", wert: anfang }), _jsx(WertKreis, { titel: "Durchgerechnet", wert: durchgerechnet })] }), _jsx("p", { className: "klein", "data-testid": "thema-belege", children: belege === 0 ? "Noch keine Belege" : belege === 1 ? "1 Beleg" : `${belege} Belege` }), gelernt && (_jsxs("section", { "data-testid": "thema-gelernt", children: [_jsx("p", { className: "klein", children: "Gelernt mit" }), _jsxs("ul", { className: "sb-quellen", children: [verweiseTexte.map((t, i) => (_jsx("li", { children: t }, `v-${i}`))), eintraege.map((e) => {
                                const optionen = themenWahlFuer?.(e.fach) ?? [];
                                return (_jsxs("li", { className: "sb-eintrag", children: [_jsx("span", { children: e.quellen.length > 0 ? e.quellen.join(" · ") : e.titel }), onThemaAendern && optionen.length > 0 && (_jsxs("select", { className: "sb-thema-wahl", "aria-label": `Thema ändern für ${e.titel}`, value: e.thema ?? "", onChange: (ev) => onThemaAendern(e.plan, ev.target.value || null), children: [_jsx("option", { value: "", children: "Ohne Thema" }), optionen.map((t) => (_jsx("option", { value: t.id, children: t.name }, t.id)))] }))] }, e.plan));
                            })] })] })), wirkt.length > 0 && (_jsxs("section", { "data-testid": "thema-wirkt", children: [_jsx("p", { className: "klein", title: "Hinweis aus deinen Logs, kein Beweis", children: "Bei dir wirkt hier" }), _jsx("p", { children: wirkt.map((a) => a.titel).join(", ") })] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
/** What a click on a point shows: how it stands, why it is connected, where it leads. */
export function KnotenTafel({ knoten: k, ort, verbindungen, vorschlaege, themaStand, eintraege = [], themenWahlFuer, onThemaAendern, themaFehler, heute, tutorDa, mehr, onWaehle, }) {
    const { lernpfad, geheZu } = useNavigation();
    const { springe, fehler } = useSprung();
    const stufe = KOENNEN[k.stand.koennen];
    const zeile = [ort, zuletztWort(k.stand.zuletzt, heute)].filter(Boolean).join(" · ");
    const verweiseTexte = k.verweise.map((v) => v.art === "seite"
        ? `${v.titel ?? "Quelle"}, S. ${v.seite}`
        : v.art === "schritt"
            ? `${v.lektion_titel} · ${v.schritt_titel || v.schritt}`
            : v.art === "lektion"
                ? v.lektion_titel
                : v.text);
    const zeigeThemaInfo = themaStand !== undefined &&
        (themaStand !== null || eintraege.length > 0 || verweiseTexte.length > 0);
    function folge(s) {
        if (s.art === "wiederholen")
            geheZu("wiederholen");
        else if (s.art === "tutor")
            geheZu("tutor");
        else if (s.art === "lektion")
            void springe(s.verweis);
        else
            lernpfad({ thema: s.aufgabe.thema ?? "", titel: s.aufgabe.titel, lektion: s.aufgabe.lektion });
    }
    const ziele = sprungZiele(k, tutorDa);
    return (_jsxs("aside", { className: "sternbild-tafel", "aria-label": "Knoten", "data-testid": "sternbild-tafel", children: [_jsx("button", { className: "sternbild-zu", "aria-label": "Schlie\u00DFen", title: "Schlie\u00DFen (Esc)", onClick: () => onWaehle(null), children: "\u00D7" }), _jsx("h2", { children: k.titel }), _jsxs("div", { className: "sternbild-stand", children: [_jsx("b", { className: `stufe-${k.stand.koennen}`, children: stufe.wort }), _jsx("span", { className: "sternbild-mess", role: "img", "aria-label": `Stärke: ${prozent(k.stand.staerke)} von 100`, children: _jsx("i", { className: `stufe-${k.stand.koennen}`, style: { width: `${prozent(k.stand.staerke)}%` } }) })] }), _jsx("p", { className: "klein", children: zeile }), zeigeThemaInfo && (_jsx(ThemaInfo, { themaStand: themaStand, extraBelege: k.stand.belege, eintraege: eintraege, verweiseTexte: verweiseTexte, themenWahlFuer: themenWahlFuer, onThemaAendern: onThemaAendern, fehler: themaFehler })), verbindungen.length > 0 && (_jsxs("section", { children: [_jsx("p", { className: "klein", children: "Verbunden, weil" }), _jsx("ul", { className: "sternbild-liste", children: verbindungen.slice(0, ZEILEN).map((v) => (_jsx("li", { children: _jsxs("button", { className: "sternbild-reihe zwei-zeilen", onClick: () => onWaehle(v.andere.id), children: [_jsx("span", { children: v.andere.titel }), _jsx("small", { children: v.grund })] }) }, `${v.kante.von}|${v.kante.nach}|${v.kante.art}`))) }), verbindungen.length > ZEILEN && _jsxs("p", { className: "klein", children: ["und ", verbindungen.length - ZEILEN, " weitere"] })] })), vorschlaege.length > 0 && (_jsxs("section", { "data-testid": "sternbild-vorschlaege", children: [_jsx("p", { className: "klein", children: "Noch nicht im Brain, wartet im Eingang" }), _jsx("ul", { className: "sternbild-liste", children: vorschlaege.slice(0, ZEILEN).map((v) => (_jsx("li", { children: _jsx("button", { className: "sternbild-reihe", onClick: () => geheZu("eingang"), children: _jsx("span", { children: v.titel }) }) }, v.id))) })] })), (ziele.length > 0 || mehr) && (_jsxs("div", { className: "sternbild-tat", children: [ziele.map((s, i) => (_jsx("button", { className: i === 0 ? "sternbild-knopf haupt" : "sternbild-knopf", onClick: () => folge(s), children: sprungText(s) }, s.art))), mehr && (_jsx("button", { className: "sternbild-knopf", onClick: () => mehr.onKlick(k.id), children: mehr.text }))] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
/** "Was verblasst" without a selection: what to pick up again, by a rule. */
export function VerblasstTafel({ liste, onWaehle }) {
    return (_jsxs("aside", { className: "sternbild-tafel", "aria-label": "Was verblasst", "data-testid": "sternbild-tafel", children: [_jsx("h2", { children: "Das verblasst gerade" }), liste.length === 0 ? (_jsx("p", { children: "Gerade nichts: Was du gut konntest, war in den letzten Wochen dran." })) : (_jsxs(_Fragment, { children: [_jsx("p", { children: "Fr\u00FCher konntest du das gut, seit Wochen war es nicht mehr dran. Tippe eines an und spring hinein." }), _jsx("ul", { className: "sternbild-liste", children: liste.map((v) => (_jsx("li", { children: _jsxs("button", { className: "sternbild-reihe", onClick: () => onWaehle(v.knoten.id), children: [_jsx("span", { children: v.knoten.titel }), _jsxs("span", { className: "sternbild-tage", children: [v.tage, " Tage"] })] }) }, v.knoten.id))) })] }))] }));
}
/** Panel for a topic star without knowledge nodes (pale star or whiteboard-only topic). */
export function ThemaTafel({ titel, ort, themaStand, eintraege, themenWahlFuer, onThemaAendern, fehler, onSchliesse, }) {
    const farbe = themaSternFarbe(themaStand);
    return (_jsxs("aside", { className: "sternbild-tafel", "aria-label": "Thema", "data-testid": "sternbild-tafel", children: [_jsx("button", { className: "sternbild-zu", "aria-label": "Schlie\u00DFen", title: "Schlie\u00DFen (Esc)", onClick: onSchliesse, children: "\u00D7" }), _jsx("h2", { children: titel }), _jsxs("p", { className: "klein", children: [_jsx("span", { className: `sb-status-wort farbe-${farbe}`, children: STERN_FARBE[farbe].wort }), ort ? ` · ${ort}` : ""] }), _jsx(ThemaInfo, { themaStand: themaStand, eintraege: eintraege, themenWahlFuer: themenWahlFuer, onThemaAendern: onThemaAendern, fehler: fehler })] }));
}
/** Panel for whiteboard entries without a topic ("Ohne Thema"): one-click topic assignment. */
export function OhneThemaTafel({ eintraege, themenWahlFuer, onThemaAendern, fehler, onSchliesse, }) {
    return (_jsxs("aside", { className: "gehirn-details", "aria-label": "Ohne Thema", "data-testid": "ohne-thema-tafel", children: [_jsxs("header", { className: "gd-kopf", children: [_jsx("span", { className: "etikett", children: "Ohne Thema" }), _jsx("button", { onClick: onSchliesse, "aria-label": "Ohne Thema schlie\u00DFen", children: "Schlie\u00DFen" })] }), _jsx("p", { className: "klein gedaempft", children: "Diese Eintr\u00E4ge sind noch keinem Thema zugeordnet. W\u00E4hle ein Thema, um sie sofort zuzuordnen." }), _jsx("ul", { className: "sb-quellen", children: eintraege.map((e) => {
                    const optionen = themenWahlFuer(e.fach);
                    return (_jsxs("li", { className: "sb-eintrag", children: [_jsxs("span", { children: [_jsx(Formeltext, { text: e.quellen.length > 0 ? e.quellen.join(" · ") : e.titel }), " \u00B7 ", datumText(e.datum)] }), _jsxs("select", { className: "sb-thema-wahl", "aria-label": `Thema wählen für ${e.titel}`, value: "", onChange: (ev) => {
                                    if (ev.target.value)
                                        onThemaAendern(e.plan, ev.target.value);
                                }, children: [_jsx("option", { value: "", children: "Thema w\u00E4hlen \u2026" }), optionen.map((t) => (_jsx("option", { value: t.id, children: t.name }, t.id)))] })] }, e.plan));
                }) }), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
