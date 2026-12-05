import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { dazugekommenEintraege } from "../ansichten/heute-karten";
import { Haken, Skizze } from "../design/Tinte";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi } from "./api";
import { Blatt, PunktText, umschalten, Wahl, WocheBalken } from "./teile";
const SCHRITTE = ["Geschafft", "Kopf leeren", "Morgen", "Ruhe"];
const IMPULSE = ["Morgen zuerst: ", "Noch unklar: ", "Frage für den Tutor: "];
/**
 * Evening check-out "Schluss für heute" (0.8.20, S1): mental offloading / shutdown ritual.
 * Step 0: only what was accomplished today + week progress.
 * Step 1: empty the head ("vormerken") so unfinished thoughts rest until tomorrow.
 * Step 2: tomorrow's plan (chosen on top, sorted by Cortex) so the brain can switch off.
 * Step 3 (BisMorgen): full-page dark calm.
 */
export function Checkout({ datum, faecher, onFertig, onAbbrechen, api = tauriTagApi, }) {
    const [vorschau, setVorschau] = useState(null);
    const [woche, setWoche] = useState(null);
    const [gewaehlt, setGewaehlt] = useState([]);
    const [notiz, setNotiz] = useState("");
    const [schritt, setSchritt] = useState(0);
    const [speichert, setSpeichert] = useState(false);
    const [fehler, setFehler] = useState(null);
    const feld = useRef(null);
    useEffect(() => {
        let aktuell = true;
        api.checkoutVorschau().then((v) => {
            if (!aktuell)
                return;
            setVorschau(v);
            setGewaehlt(v.morgen_vorschlag.filter((id) => v.morgen_auswahl.some((p) => p.id === id)));
        }, (e) => aktuell && setFehler(String(e)));
        api.woche().then((w) => aktuell && setWoche(w), () => { });
        return () => {
            aktuell = false;
        };
    }, [api]);
    async function fertig() {
        if (speichert)
            return;
        setSpeichert(true);
        setFehler(null);
        try {
            await api.checkoutAbschliessen(notiz.trim() || null, gewaehlt);
            onFertig();
        }
        catch (e) {
            setFehler(String(e));
            setSpeichert(false);
        }
    }
    function impulsEinfuegen(text) {
        setNotiz((alt) => (alt.trim() ? `${alt.trimEnd()} · ${text}` : text));
        feld.current?.focus();
    }
    const fehlerZeile = fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }));
    if (!vorschau) {
        return (_jsx("div", { className: "tag-seite", "data-testid": "checkout", children: fehlerZeile ?? _jsx("p", { className: "gedaempft", children: "Dein Tag wird zusammengez\u00E4hlt \u2026" }) }));
    }
    const geschafft = [
        ...vorschau.geschafft.map((p) => ({ key: p.id, inhalt: _jsx(PunktText, { punkt: p, faecher: faecher }) })),
        ...dazugekommenEintraege(vorschau.dazugekommen).map((e) => ({ key: e.text, inhalt: `${e.anzahl} ${e.text}` })),
    ];
    const aktionen = schritt === 0 ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", onClick: onAbbrechen, children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", onClick: () => setSchritt(1), children: "Weiter" })] })) : schritt === 1 ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", onClick: () => setSchritt(0), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", onClick: () => setSchritt(2), children: "Weiter" })] })) : (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", disabled: speichert, onClick: () => setSchritt(1), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", disabled: speichert, onClick: () => void fertig(), children: "Fertig, bis morgen" })] }));
    return (_jsx("div", { className: "tag-seite", "data-testid": "checkout", children: _jsxs(Blatt, { schritt: schritt, von: 4, schritte: SCHRITTE, aktionen: aktionen, onSchritt: (i) => !speichert && setSchritt(i), children: [schritt === 0 && (_jsxs("div", { className: "tag-fluss", children: [_jsxs("div", { className: "tag-spalte", children: [_jsxs("div", { className: "tag-kopf", children: [_jsxs("div", { children: [_jsxs("p", { className: "klein gedaempft", children: [datum, ", abends"] }), _jsxs("h1", { children: ["Schau, was du ", _jsx("em", { className: "titelwort", children: "geschafft" }), " hast", _jsx("span", { className: "titelpunkt", children: "." })] })] }), _jsx(Skizze, { name: "mond" })] }), geschafft.length > 0 ? (_jsxs(_Fragment, { children: [_jsxs("div", { className: "tag-ruhe-banner", children: [_jsx(Haken, { zieht: true }), _jsxs("div", { children: [_jsx("strong", { children: "Gut gemacht." }), _jsxs("p", { className: "klein gedaempft", children: [geschafft.length, " ", geschafft.length === 1 ? "Punkt" : "Punkte", " heute geschafft \u2013 der Rest darf liegen bleiben."] })] })] }), _jsx("ul", { className: "tag-geschafft tag-reihum", "data-testid": "checkout-geschafft", children: geschafft.map((g, i) => (_jsxs("li", { style: { "--i": Math.min(i, 8) }, children: [_jsx(Haken, { zieht: true }), g.inhalt] }, g.key))) })] })) : (_jsxs("div", { className: "tag-leer-karte", children: [_jsx("strong", { children: "Heute war ruhig." }), _jsx("p", { className: "klein gedaempft", children: "Morgen geht es in Ruhe weiter \u2013 auch Pausen geh\u00F6ren dazu." })] }))] }), woche && woche.faecher.length > 0 && (_jsx("div", { className: "tag-spalte", children: _jsxs("div", { className: "tag-karte", children: [_jsx("h2", { children: "Diese Woche" }), _jsx(WocheBalken, { woche: woche, faecher: faecher })] }) }))] })), schritt === 1 && (_jsxs("div", { className: "tag-fluss tag-offload", children: [_jsxs("div", { className: "tag-kopf-kompakt", children: [_jsx("p", { className: "klein gedaempft", children: "Kopf leeren \u00B7 raus aus dem Arbeitsged\u00E4chtnis" }), _jsxs("h1", { children: ["Willst du dir etwas ", _jsx("em", { className: "titelwort", children: "vormerken" }), "?"] }), _jsx("p", { className: "klein gedaempft", children: "Parke hier alles, was noch im Kopf kreist \u2013 morgen fr\u00FCh wartet es im Check-in. Du kannst es auch leer lassen." })] }), _jsxs("div", { className: "tag-eingabe", children: [_jsx("input", { ref: feld, type: "text", "data-testid": "checkout-notiz", "aria-label": "F\u00FCr morgen vormerken", placeholder: "Tippen oder diktieren \u2026", value: notiz, onChange: (e) => setNotiz(e.target.value) }), _jsx(FeldDiktat, { feld: feld, wert: notiz, onWert: setNotiz })] }), _jsx("div", { className: "tag-impulse", role: "group", "aria-label": "Gedanken-Starter", children: IMPULSE.map((imp) => (_jsxs("button", { type: "button", className: "tag-impuls", onClick: () => impulsEinfuegen(imp), children: ["+ ", imp.trim()] }, imp))) }), notiz.trim() && (_jsx("p", { className: "klein gedaempft", children: "Wird morgen fr\u00FCh direkt im Check-in gezeigt \u2013 raus aus dem Kopf." }))] })), schritt === 2 && (_jsxs("div", { className: "tag-fluss", children: [_jsxs("div", { className: "tag-kopf-kompakt", children: [_jsx("p", { className: "klein gedaempft", children: "Morgen ist versorgt \u2013 danach ist wirklich Feierabend" }), _jsxs("h1", { children: [_jsx("em", { className: "titelwort", children: "Morgen" }), _jsx("span", { className: "titelpunkt", children: "." })] })] }), vorschau.morgen_auswahl.length > 0 ? (_jsx(Wahl, { auswahl: vorschau.morgen_auswahl, gewaehlt: gewaehlt, faecher: faecher, onWechsel: (id) => setGewaehlt((g) => umschalten(g, id)), gewaehltTitel: "F\u00FCr morgen geplant", poolTitel: "Weitere Punkte dieser Woche" })) : (_jsx("p", { className: "gedaempft", children: "F\u00FCr morgen ist nichts offen." })), _jsxs("div", { className: "tag-start-anker", children: [_jsx("button", { type: "button", className: "primaer tag-los-knopf", disabled: speichert, onClick: () => void fertig(), children: "Tag abschlie\u00DFen" }), _jsx("span", { className: "klein gedaempft", children: "Morgen steht \u2013 danach zeigt die App bis morgen Ruhe." })] })] })), fehlerZeile] }) }));
}
/** After the check-out: the page goes dark and still, with a quiet way back in if needed. */
export function BisMorgen({ onWeiter }) {
    return (_jsx("div", { className: "tag-seite", "data-testid": "bis-morgen", children: _jsx(Blatt, { schritt: 3, von: 4, nacht: true, children: _jsxs("div", { className: "tag-ruhe", children: [_jsx(Skizze, { name: "mond" }), _jsxs("h1", { children: ["Bis ", _jsx("em", { className: "titelwort", children: "morgen" }), _jsx("span", { className: "titelpunkt", children: "." })] }), _jsx("p", { className: "randnotiz", children: "morgen ist geplant" }), _jsx("p", { className: "klein gedaempft", children: "Kopf aus. Bis dahin zeigt die App nichts F\u00E4lliges mehr." }), onWeiter && (_jsx("button", { type: "button", className: "verweis tag-ruhe-weiter", onClick: onWeiter, children: "Doch noch kurz rein" }))] }) }) }));
}
