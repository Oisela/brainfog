import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { kapitelVon, naechstesThema, themaNummer } from "../ansichten/faecher-darstellung";
import { StufenMarke } from "../ansichten/Stufen";
import { zeigeImTutor } from "../buehne/lokal";
import { obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { useNavigation } from "../layout/navigation";
import { tauriAblageApi } from "./api";
import { alleDinge, KEINE_DATEN, regal, REGAL, SPROSSEN } from "./regal";
import "./ablage.css";
/** Below this the column covers the sheet (as in `ablage.css`). */
const SCHMAL = "(max-width: 860px)";
/** Where he was, so coming back from the tutor shows the same sheet. */
let zuletzt = null;
/** The first topic not on A yet, or the first one; the whole subject when it has none. */
function startThema(f) {
    return (naechstesThema(f.themen) ?? f.themen[0])?.id ?? null;
}
function istTextfeld(el) {
    return el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}
/** ↑/↓ walk the buttons of one list (the topics, or one compartment with its parts). */
function pfeil(e) {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey)
        return;
    const liste = e.target.closest("[data-liste]");
    if (!liste || !e.target.matches(".pf"))
        return;
    const knoepfe = [...liste.querySelectorAll("button.pf")];
    const ziel = knoepfe[knoepfe.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!ziel)
        return;
    e.preventDefault();
    ziel.focus();
}
/** The ladder of a topic. The core does not report its four rungs yet, so none is guessed. */
function Leiter() {
    return (_jsxs("div", { className: "ablage-leiter", children: [_jsx("ul", { "aria-label": "Lernstand", children: SPROSSEN.map((s) => (_jsx("li", { "aria-label": `${s}: ${KEINE_DATEN}`, children: s }, s))) }), _jsx(Hilfe, { name: "Lernstand", text: "Die vier Sprossen zeigen, wie weit du ein Thema kannst; die letzte hei\u00DFt: du rechnest die Aufgabe selbst. Der Kern liefert sie noch nicht, darum steht hier nichts Gesch\u00E4tztes.", children: _jsx("span", { className: "klein gedaempft", children: KEINE_DATEN }) })] }));
}
/**
 * The Ablage (UI-G-7, entwuerfe/gesamt): what the tutor builds and brings back, by subject and
 * topic, in four fixed compartments. Learning happens in the tutor; here one grip opens a thing
 * there. Everything shown comes from core commands; nothing here computes a state.
 */
export function Ablage({ api = tauriAblageApi }) {
    const { geheZu } = useNavigation();
    const [uebersicht, setUebersicht] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [ort, setOrt] = useState(zuletzt);
    const [daten, setDaten] = useState(null);
    const [wahl, setWahl] = useState(null);
    const [meldung, setMeldung] = useState(null);
    // `null`: as the width decides (open beside the sheet, closed on a narrow window).
    const [spalte, setSpalte] = useState(null);
    useEffect(() => {
        api.uebersicht().then(setUebersicht, (e) => setFehler(String(e)));
    }, [api]);
    const fach = uebersicht?.faecher.find((f) => f.id === ort?.fach) ?? uebersicht?.faecher[0] ?? null;
    const thema = fach && ort?.fach === fach.id ? ort.thema : fach ? startThema(fach) : null;
    useEffect(() => {
        if (!fach)
            return;
        zuletzt = { fach: fach.id, thema };
        let aktiv = true;
        setDaten(null);
        api.fach(fach.id).then((d) => aktiv && setDaten(d), (e) => aktiv && setFehler(String(e)));
        return () => {
            aktiv = false;
        };
    }, [api, fach?.id]);
    const faecher = daten ? regal(daten, thema) : null;
    const gewaehlt = faecher && wahl ? (alleDinge(faecher).find((d) => d.id === wahl) ?? null) : null;
    async function oeffne(d) {
        if (!d.ziel)
            return;
        setMeldung(null);
        try {
            zeigeImTutor(await api.befehl(d.ziel));
            geheZu("tutor");
        }
        catch (e) {
            setMeldung({ id: d.id, text: String(e) });
        }
    }
    const oeffneRef = useRef(oeffne);
    oeffneRef.current = oeffne;
    const gewaehltRef = useRef(gewaehlt);
    gewaehltRef.current = gewaehlt;
    function spalteUm() {
        const schmal = !!window.matchMedia?.(SCHMAL).matches;
        setSpalte(spalte === "auf" || (spalte === null && !schmal) ? "zu" : "auf");
    }
    const spalteUmRef = useRef(spalteUm);
    spalteUmRef.current = spalteUm;
    // T opens the selected thing, U the column: the design's two keys of the Ablage.
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey || istTextfeld(e.target))
                return;
            if (obersterDialog())
                return;
            const k = e.key.toLowerCase();
            if (k === "t" && gewaehltRef.current?.ziel) {
                e.preventDefault();
                void oeffneRef.current(gewaehltRef.current);
            }
            else if (k === "u") {
                e.preventDefault();
                spalteUmRef.current();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    function waehleOrt(fachId, themaId) {
        setOrt({ fach: fachId, thema: themaId });
        zuletzt = { fach: fachId, thema: themaId };
        setWahl(null);
        setMeldung(null);
        // On a narrow window the column covers the sheet; choosing is what it was opened for.
        if (spalte === "auf" && window.matchMedia?.(SCHMAL).matches)
            setSpalte(null);
    }
    if (fehler || !uebersicht) {
        return (_jsx("section", { className: "ansicht", children: fehler ? (_jsx("p", { className: "fehler", role: "alert", children: fehler })) : (_jsx("p", { className: "gedaempft", children: "Die Ablage l\u00E4dt \u2026" })) }));
    }
    if (!fach) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Ablage" }), _jsx("p", { children: "Noch kein Fach im Vault. Leg eines an, dann liegt hier, was der Tutor dazu baut." }), _jsx("button", { className: "primaer", onClick: () => geheZu("faecher"), children: "Zu den F\u00E4chern" })] }));
    }
    const themaZeile = fach.themen.find((t) => t.id === thema) ?? null;
    const leer = fach.themen.length === 0 && !!faecher && faecher.every((f) => f.length === 0);
    function dingZeile(d) {
        const an = d.id === wahl;
        return (_jsxs("li", { className: "ablage-ding", children: [_jsxs("button", { className: "pf", "aria-current": an ? "true" : undefined, onClick: () => setWahl(d.id), children: [_jsxs("span", { className: "t", children: [_jsx("b", { children: d.titel }), d.zusatz && _jsx("span", { children: d.zusatz })] }), _jsx("span", { className: `status status-${d.status.klasse}`, children: d.status.wort })] }), an && (_jsxs("div", { className: "ablage-taten", children: [d.ziel ? (_jsxs("button", { className: "primaer", onClick: () => void oeffne(d), children: ["Im Tutor \u00F6ffnen ", _jsx("kbd", { children: "T" })] })) : (_jsx("span", { className: "klein gedaempft", children: d.status.klasse === "fehler" ? "Lässt sich nicht öffnen." : "Hier gibt es nichts zu öffnen." })), meldung?.id === d.id && (_jsx("span", { className: "klein fehler", role: "alert", children: meldung.text }))] })), d.teile && d.teile.length > 0 && _jsx("ul", { children: d.teile.map(dingZeile) })] }, d.id));
    }
    return (_jsxs("section", { className: "ablage", "data-spalte": spalte ?? undefined, onKeyDown: pfeil, children: [_jsxs("aside", { className: "ablage-spalte", "aria-label": "F\u00E4cher und Themen", children: [_jsx("div", { className: "auswahl", role: "group", "aria-label": "Fach", children: uebersicht.faecher.map((f) => (_jsx("button", { "aria-pressed": f.id === fach.id, title: f.titel, onClick: () => waehleOrt(f.id, startThema(f)), children: f.kurz ?? f.titel }, f.id))) }), _jsxs("ul", { className: "ablage-liste", "data-liste": true, children: [_jsx("li", { children: _jsx("button", { className: "pf", "aria-current": thema === null ? "true" : undefined, onClick: () => waehleOrt(fach.id, null), children: _jsx("span", { className: "t", children: "Ganzes Fach" }) }) }), kapitelVon(fach.themen).map((k) => (_jsxs("li", { children: [_jsx("h3", { children: k.nr !== null ? `${k.nr} ${k.titel}` : k.titel }), _jsx("ul", { children: k.themen.map((t) => (_jsx("li", { children: _jsxs("button", { className: "pf", "aria-current": t.id === thema ? "true" : undefined, onClick: () => waehleOrt(fach.id, t.id), children: [themaNummer(t) && _jsx("span", { className: "nr", children: themaNummer(t) }), _jsx("span", { className: "t", children: t.titel }), _jsx(StufenMarke, { stufe: t.stufe })] }) }, t.id))) })] }, k.schluessel)))] }), fach.themen.length === 0 && _jsx("p", { className: "klein gedaempft", children: "In diesem Fach gibt es noch keine Themen." })] }), _jsx("div", { className: "ablage-platz", children: _jsxs("article", { className: "ablage-blatt", children: [_jsxs("div", { className: "ablage-kopf", children: [_jsxs("button", { className: "ablage-themen-knopf", "aria-expanded": spalte === "auf", onClick: spalteUm, children: ["Themen ", _jsx("kbd", { children: "U" })] }), _jsx("h1", { children: themaZeile ? `${themaNummer(themaZeile)} ${themaZeile.titel}`.trim() : thema === null ? "Ganzes Fach" : fach.titel }), themaZeile && _jsx(Leiter, {})] }), !faecher ? (_jsx("p", { className: "gedaempft", children: "Das Fach l\u00E4dt \u2026" })) : leer ? (_jsxs(_Fragment, { children: [_jsx("p", { children: "Hier liegt noch nichts. Bring dem Tutor ein Skript oder ein Blatt, dann legt er Lernpfade, Tafeln und Abschnitte hier ab." }), _jsx("p", { children: _jsx("button", { className: "primaer", onClick: () => geheZu("tutor"), children: "Zum Tutor" }) })] })) : (_jsx("div", { className: "ablage-regal", children: REGAL.map((name, i) => (_jsxs("section", { className: "ablage-fach", "aria-label": name, children: [_jsxs("h2", { children: [name, faecher[i].length > 0 && _jsx("span", { className: "klein gedaempft", children: faecher[i].length })] }), faecher[i].length > 0 ? (_jsx("ul", { className: "ablage-liste", "data-liste": true, children: faecher[i].map(dingZeile) })) : (_jsx("p", { className: "klein gedaempft", children: "Noch nichts." }))] }, name))) })), daten && daten.fehler.length > 0 && (_jsxs("p", { className: "klein fehler", role: "alert", children: ["Nicht alles lie\u00DF sich lesen: ", daten.fehler.join(" · ")] }))] }) })] }));
}
