import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { datumText, kapitelVon, themaNummer } from "../ansichten/faecher-darstellung";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { Haken, Kreis } from "../design/Tinte";
import { inTagen } from "../tag/Home";
import { tauriTagApi } from "../tag/api";
import { tageText } from "../tag/teile";
import { alleinText, blaetterVon, KAESTCHEN_WORT, skriptText } from "./bloecke";
import { fristenLaden } from "./fachApi";
import "./fach.css";
// "Fach: Themen" (0.8.20, S4; docs/entwurf/v0.8.20/semesterplan/index.html, "Fach: Themen"): on
// top a box per topic by chapter, below every topic as a block with what belongs to it. What a
// box or a task shows comes from the core (F1).
const LEGENDE = ["sitzt", "mit_hilfe", "diese_woche", "offen"];
/** A box per topic, by chapter. `klein` is the row in the Cortex overview: no numbers, no clicks. */
export function KaestchenReihe({ bloecke, klein = false, onThema, }) {
    return (_jsx("div", { className: klein ? "kq klein" : "kq", "aria-hidden": klein || undefined, children: kapitelVon(bloecke).map((k) => (_jsxs("div", { className: "kap", children: [!klein && _jsx("span", { className: "klein gedaempft", children: k.nr !== null ? `Kap. ${k.nr}` : k.titel }), _jsx("div", { className: "qs", children: k.themen.map((b) => klein ? (_jsx("i", { className: `q ${b.kaestchen}` }, b.id)) : (_jsx("button", { className: `q ${b.kaestchen}`, "data-testid": "kaestchen", "aria-label": `${b.titel}: ${KAESTCHEN_WORT[b.kaestchen]}`, onClick: () => onThema?.(b.id), children: b.nr ?? "" }, b.id))) })] }, k.schluessel))) }));
}
/** The line under the title and the subject's deadlines (0.8.20, S4: "Fristen des Fachs oben"). */
export function FachKopf({ fach }) {
    const [woche, setWoche] = useState(null);
    const [fristen, setFristen] = useState([]);
    const [stand, setStand] = useState(0);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let lebt = true;
        // Without the plan or the deadlines the head just says less.
        tauriTagApi.woche().then((w) => {
            const f = w?.faecher.find((x) => x.fach === fach.id);
            if (lebt)
                setWoche(f ? `diese Woche ${tageText(f.ist_lerntage, f.soll_lerntage)}` : null);
        }, () => { });
        fristenLaden(fach.id).then((f) => lebt && setFristen(f.filter((x) => x.art !== "termin")), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, stand]);
    async function abhaken(id) {
        try {
            await tauriTagApi.punktAbhaken(id);
            setFehler(null);
            setStand((n) => n + 1);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const zeile = [
        fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : null,
        fach.tage_bis !== null && fach.tage_bis >= 0 ? `${fach.tage_bis} Tage` : null,
        woche,
        hilfsmittelText(fach.angaben?.hilfsmittel),
    ].filter(Boolean);
    return (_jsxs(_Fragment, { children: [zeile.length > 0 && _jsx("p", { className: "klein fach-zeile", children: zeile.join(" · ") }), fristen.length > 0 && (_jsxs("section", { className: "rahmen rahmen-frist fach-fristen", "aria-label": "Fristen", "data-testid": "fach-fristen", children: [_jsx("span", { className: "klein gedaempft", children: "Fristen" }), _jsx("ul", { children: fristen.map((f) => (_jsxs("li", { children: [f.abhakbar && f.id ? (_jsxs("label", { children: [_jsx("input", { type: "checkbox", onChange: () => void abhaken(f.id) }), " ", f.titel] })) : (_jsx("span", { children: f.titel })), _jsxs("span", { className: "klein gedaempft", children: [" ", "\u00B7 ", datumText(f.tag), " \u00B7 ", inTagen(f.tage), f.gesamt !== null && ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig`] })] }, `${f.art}-${f.id}`))) }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }))] }))] }));
}
function Aufgabe({ a, onOeffne }) {
    const titel = (_jsx("button", { className: "verweis", onClick: () => onOeffne(a), children: a.titel }));
    if (a.zweck === "verstehen") {
        const durch = a.stand !== "offen";
        return (_jsxs("li", { children: [_jsx("span", { className: "z", "aria-label": durch ? "durchgegangen" : "noch nicht durchgegangen", children: durch ? _jsx(Haken, {}) : _jsx(Kreis, {}) }), titel] }));
    }
    const hilfe = a.stand !== "offen";
    const allein = a.stand === "allein";
    return (_jsxs("li", { children: [_jsxs("span", { className: "z2", role: "img", "aria-label": `mit Hilfe ${hilfe ? "geschafft" : "offen"}, allein ${allein ? "geschafft" : "offen"}`, children: [_jsx("i", { className: hilfe ? "k voll" : "k" }), _jsx("i", { className: allein ? "k voll" : "k" })] }), titel] }));
}
function Block({ b, offen, onUmschalten, onLernpfad, onAufgabe, onBlatt, onLesen, onKarten, }) {
    const verstehen = b.aufgaben.filter((a) => a.zweck === "verstehen");
    const koennen = b.aufgaben.filter((a) => a.zweck === "koennen");
    const oeffne = (a) => a.lektion ? onLernpfad({ thema: b.id, titel: a.titel, lektion: a.lektion }) : a.pruefung && onAufgabe(a.pruefung, a.nr);
    const nr = themaNummer(b);
    return (_jsxs("section", { className: "fach-block", id: `block-${b.id}`, "data-testid": "themen-block", "aria-label": b.titel, children: [_jsxs("header", { className: "tinte-unter", children: [_jsx("button", { className: "fach-block-kopf", "aria-expanded": offen, onClick: onUmschalten, children: _jsxs("h3", { children: [nr && _jsx("span", { className: "nr", children: nr }), " ", b.titel] }) }), _jsx("span", { className: b.kaestchen === "sitzt" ? "klein gut" : "klein gedaempft", children: KAESTCHEN_WORT[b.kaestchen] }), alleinText(b.aufgaben) && _jsx("span", { className: "klein gedaempft", children: alleinText(b.aufgaben) })] }), offen && (_jsxs("div", { className: "fach-block-innen", children: [verstehen.length > 0 && (_jsxs(_Fragment, { children: [_jsx("h4", { className: "klein gedaempft", children: "Zum Verstehen \u00B7 einmal durchgehen" }), _jsx("ul", { className: "posten", children: verstehen.map((a) => (_jsx(Aufgabe, { a: a, onOeffne: oeffne }, `${a.titel}-${a.lektion ?? a.pruefung}`))) })] })), koennen.length > 0 && (_jsxs(_Fragment, { children: [_jsx("h4", { className: "klein gedaempft", children: "Muss ich k\u00F6nnen \u00B7 mit Hilfe, allein" }), _jsx("ul", { className: "posten", children: koennen.map((a) => (_jsx(Aufgabe, { a: a, onOeffne: oeffne }, `${a.titel}-${a.lektion ?? a.pruefung}`))) })] })), _jsx("h4", { className: "klein gedaempft", children: "Dateien" }), _jsxs("p", { className: "klein marken", children: [_jsx("button", { className: "marke", onClick: () => onLernpfad({ thema: b.id, titel: b.titel }), children: "Lernpfad" }), b.skript.map((s) => (_jsx("button", { className: "marke", onClick: onLesen, children: skriptText(s) }, s.nr))), blaetterVon(b.aufgaben).map((bl) => (_jsx("button", { className: "marke", onClick: () => onBlatt(bl.id), children: bl.titel }, bl.id))), b.whiteboards.map((w) => (_jsxs("span", { className: "marke", title: "Whiteboard", children: ["Whiteboard ", w.titel] }, w.id))), b.karten > 0 && (_jsxs("button", { className: "marke", onClick: onKarten, children: [b.karten, " ", b.karten === 1 ? "Karte" : "Karten"] }))] })] }))] }));
}
/** The tab "Themen": the overview of boxes, then the topics as blocks by chapter. */
export function FachThemen({ bloecke, start, onLernpfad, onAufgabe, onBlatt, onLesen, onKarten, }) {
    // What is going on stays open: started with help or planned this week.
    const [offen, setOffen] = useState(() => new Set([...(start ? [start] : []), ...bloecke.filter((b) => b.kaestchen === "mit_hilfe" || b.kaestchen === "diese_woche").map((b) => b.id)]));
    const [ziel, setZiel] = useState(start ?? null);
    useEffect(() => {
        if (!ziel)
            return;
        const el = document.getElementById(`block-${ziel}`);
        el?.scrollIntoView?.({ block: "start" });
        el?.querySelector(".fach-block-kopf")?.focus();
    }, [ziel]);
    function springe(id) {
        setOffen((o) => new Set(o).add(id));
        setZiel(id);
    }
    function umschalten(id) {
        setOffen((o) => {
            const n = new Set(o);
            if (!n.delete(id))
                n.add(id);
            return n;
        });
    }
    if (bloecke.length === 0)
        return _jsx("p", { className: "gedaempft", children: "In diesem Fach gibt es noch keine Themen." });
    return (_jsxs("div", { role: "tabpanel", "aria-label": "Themen", className: "fach-themen", children: [_jsxs("section", { "aria-labelledby": "ueberblick-h", children: [_jsxs("h2", { id: "ueberblick-h", children: ["\u00DCberblick", " ", _jsxs("small", { className: "klein gedaempft", children: [bloecke.length, " ", bloecke.length === 1 ? "Thema" : "Themen", " \u00B7 ", bloecke.filter((b) => b.kaestchen === "sitzt").length, " sitzen"] })] }), _jsx(KaestchenReihe, { bloecke: bloecke, onThema: springe }), _jsx("p", { className: "qleg klein gedaempft", children: LEGENDE.map((k) => (_jsxs("span", { children: [_jsx("i", { className: `q ${k}`, "aria-hidden": "true" }), KAESTCHEN_WORT[k]] }, k))) })] }), kapitelVon(bloecke).map((k) => (_jsxs("section", { className: "fach-kapitel", "aria-label": k.titel, children: [_jsx("h2", { children: k.nr !== null ? `${k.nr} · ${k.titel}` : k.titel }), k.themen.map((b) => (_jsx(Block, { b: b, offen: offen.has(b.id), onUmschalten: () => umschalten(b.id), onLernpfad: onLernpfad, onAufgabe: onAufgabe, onBlatt: onBlatt, onLesen: onLesen, onKarten: onKarten }, b.id)))] }, k.schluessel)))] }));
}
