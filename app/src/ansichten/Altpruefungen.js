import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { altpruefungen, kiProbeBestaetigen, probeListe, pruefbereich, unberuehrtSetzen, } from "../api";
import { aufsparenEntscheiden, aufsparenOffen } from "../cortex/fachApi";
import { Hilfe } from "../design/Hilfe";
import { wochenText } from "../tag/teile";
import { SymbolBild } from "../design/SymbolBild";
import { KiProbeErzeugen } from "./KiProbeErzeugen";
import { MiniTests } from "./MiniTests";
import { antrittText, artText, ausblickPunkte, ausblickStufe, ausblickZahlen, balkenZeilen, einordnungText, einschaetzungText, erlaubtText, heatmapHinweis, kiStandText, pruefungName, punkteText, vorschlagText, } from "./pruefungen-darstellung";
import "./altpruefungen.css";
/** "Alles üben" hides the hint for this app session only; the core stores nothing for it. */
const ausgeblendet = new Set();
function Heatmap({ daten }) {
    const zeilen = balkenZeilen(daten.heatmap);
    if (zeilen.length === 0)
        return null;
    const hinweis = heatmapHinweis(daten.heatmap);
    return (_jsxs("div", { className: "stapel heat-block", children: [_jsx("h3", { id: "heatmap-titel", children: "Wo die Punkte liegen" }), hinweis && _jsx("p", { className: "gedaempft klein", children: hinweis }), _jsx("ul", { className: "heatmap", "aria-labelledby": "heatmap-titel", children: zeilen.map((z) => (_jsxs("li", { className: z.ohneFamilie ? "heat-zeile ohne" : "heat-zeile", children: [_jsx("span", { className: "heat-name", children: z.name }), _jsx("span", { className: "heat-balken", role: "img", "aria-label": `${punkteText(z.punkte)}${z.anteilProzent !== null ? `, ${Math.round(z.anteilProzent)} Prozent` : ""}`, children: _jsx("span", { className: "heat-fuellung", style: { width: `${z.breite}%` } }) }), _jsxs("span", { className: "gedaempft heat-zahlen", children: [punkteText(z.punkte), z.antritte !== null && ` · ${antrittText(z.antritte)}`] })] }, `${z.kapitel ? "k" : "f"}-${z.name}`))) })] }));
}
/** What could come. Facts first; the words for how often only come with enough material. */
function AusblickBlock({ ausblick }) {
    const gefragt = ausblick.themen.filter((t) => t.einordnung !== "nie");
    const nie = ausblick.themen.filter((t) => t.einordnung === "nie");
    return (_jsxs("div", { className: "stapel ausblick", children: [_jsx("h3", { id: "ausblick-titel", children: "Was kommen k\u00F6nnte" }), _jsx("p", { className: ausblick.unsicher ? "ausblick-hinweis unsicher" : "gedaempft klein", children: ausblick.hinweis }), gefragt.length > 0 && (_jsxs("table", { className: "ausblick-tabelle", "aria-labelledby": "ausblick-titel", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", children: "Thema" }), _jsx("th", { scope: "col", children: "Wie oft" }), _jsxs("th", { scope: "col", children: [_jsx(SymbolBild, { name: "uhr", groesse: 14 }), _jsx("span", { className: "unsichtbar", children: "Pr\u00FCfungen" })] }), _jsxs("th", { scope: "col", children: [_jsx(SymbolBild, { name: "aufgaben", groesse: 14 }), _jsx("span", { className: "unsichtbar", children: "\u00DCbungen" })] }), _jsx("th", { scope: "col", children: "Punkte" })] }) }), _jsx("tbody", { children: gefragt.map((t) => (_jsxs("tr", { title: ausblickZahlen(t, ausblick.pruefungen), children: [_jsx("td", { children: t.titel }), _jsx("td", { children: _jsx("span", { className: "ausblick-stufe", role: "img", "aria-label": einordnungText(t.einordnung), children: [1, 2, 3].map((n) => (_jsx("i", { className: n <= ausblickStufe(t.einordnung) ? "voll" : undefined }, n))) }) }), _jsx("td", { className: "zahl", children: t.pruefungen > 0 ? `${t.pruefungen}/${ausblick.pruefungen}` : "–" }), _jsx("td", { className: "zahl", children: t.uebungen > 0 ? t.uebungen : "–" }), _jsx("td", { className: "zahl", children: ausblickPunkte(t) })] }, t.thema))) })] })), nie.length > 0 && (_jsxs("p", { className: "gedaempft klein", children: ["Bisher nicht gefragt, kann trotzdem kommen: ", nie.map((t) => t.titel).join(", ")] })), ausblick.ohne_thema > 0 && (_jsx("p", { className: "gedaempft klein", children: ausblick.ohne_thema === 1
                    ? "Eine Teilaufgabe nennt kein Thema und zählt deshalb nicht mit."
                    : `${ausblick.ohne_thema} Teilaufgaben nennen kein Thema und zählen deshalb nicht mit.` }))] }));
}
const ZUSTAND = {
    aufgespart: "aufgespart",
    zum_ueben: "zum Üben",
    geschrieben: "geschrieben",
};
/** State and place in the plan (0.8.20, S5): "aufgespart · Woche 11. – 17. 1.". */
export function zustandText(p) {
    if (!p.zustand)
        return null;
    const plan = p.im_plan ?? [];
    const wo = plan.length > 0 ? plan.map((ab) => `Woche ${wochenText(ab)}`).join(", ") : "nicht geplant";
    return `${ZUSTAND[p.zustand]} · ${wo}`;
}
function PruefungZeile({ p, onStart, onBestaetigen, }) {
    const ki = p.art === "ki_probe";
    const zustand = zustandText(p);
    return (_jsxs("li", { className: "pruefung", children: [_jsxs("div", { className: "pruefung-kopf", children: [_jsxs("span", { className: "pruefung-titel", children: [ki ? p.titel : `${pruefungName(p)} · ${artText(p.art)}`, _jsxs("span", { className: "gedaempft", children: [" \u00B7 ", punkteText(p.max)] }), p.unberuehrt && _jsx("span", { className: "marke", children: " unber\u00FChrt" }), ki && _jsxs("span", { className: "marke", children: [" ", p.ki === "geprueft" ? "geprüft" : "ungeprüft"] })] }), _jsxs("button", { className: "mit-symbol", onClick: () => onStart(p), children: [_jsx(SymbolBild, { name: "uhr" }), p.zustand === "aufgespart" ? "Jetzt schreiben" : "Probeprüfung starten"] })] }), _jsx("p", { className: "gedaempft klein pruefung-einschaetzung", children: ki ? kiStandText(p) : einschaetzungText(p) }), zustand && (_jsx("p", { className: "klein pruefung-zustand", "data-testid": "pruefung-zustand", children: zustand })), ki && p.ki !== "geprueft" && onBestaetigen && (_jsx("button", { className: "klein", onClick: () => onBestaetigen(p), children: "Stimmt, als gepr\u00FCft markieren" })), p.teilaufgaben && p.teilaufgaben.length > 0 && (_jsxs("details", { className: "gedaempft pruefung-teile", children: [_jsxs("summary", { children: [p.teilaufgaben.length, " Teilaufgaben"] }), _jsx("ul", { children: p.teilaufgaben.map((t) => (_jsxs("li", { className: "mono", children: [t.nr, " \u00B7 ", punkteText(t.punkte), t.typ && ` · ${t.typ}`, t.familie && ` · ${t.familie}`] }, t.nr))) })] }))] }));
}
export function Altpruefungen({ fachId, onProbe, version, }) {
    const [daten, setDaten] = useState(null);
    const [bereich, setBereich] = useState(null);
    const [laufend, setLaufend] = useState([]);
    const [fehler, setFehler] = useState(null);
    const [aufsparen, setAufsparen] = useState([]);
    const [, neuZeichnen] = useState(0);
    const lade = useCallback(() => {
        setFehler(null);
        // The exam area is an addition: without it the past exams are shown as they always were.
        void pruefbereich(fachId).then(setBereich, () => setBereich(null));
        // Proposals of the tutor or Claude (0.8.20, S5); without them the list stands as before.
        void aufsparenOffen(fachId).then(setAufsparen, () => setAufsparen([]));
        return Promise.all([altpruefungen(fachId), probeListe()])
            .then(([a, p]) => {
            setDaten(a);
            setLaufend(p.filter((z) => z.fach === fachId && (z.phase !== "abgegeben" || !z.vollstaendig)));
        })
            .catch((e) => setFehler(String(e)));
    }, [fachId]);
    useEffect(() => {
        void lade();
    }, [lade, version]);
    async function bestaetigen(p) {
        try {
            await kiProbeBestaetigen(p.id);
            await lade();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function entscheide(vorschlag, ja) {
        try {
            await aufsparenEntscheiden(vorschlag, ja);
            await lade();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function setzeUnberuehrt(id, wert) {
        try {
            await unberuehrtSetzen(id, wert);
            await lade();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    if (fehler)
        return _jsx("p", { className: "fehler", children: fehler });
    if (!daten)
        return null;
    const vorschlag = daten.vorschlag && !ausgeblendet.has(daten.vorschlag.pruefung) ? daten.vorschlag : null;
    const vorgeschlagen = vorschlag
        ? daten.pruefungen.find((p) => p.id === vorschlag.pruefung)
        : undefined;
    // Sheets have their place under "Aufgaben".
    const echte = daten.pruefungen.filter((p) => p.art !== "ki_probe" && p.art !== "uebung");
    const kiProben = daten.pruefungen.filter((p) => p.art === "ki_probe");
    const starte = (x) => onProbe({ art: "neu", pruefung: x, erlaubt: erlaubtText(daten.angaben, x) });
    return (_jsxs("section", { className: "altpruefungen stapel", "aria-labelledby": `alt-${fachId}`, children: [_jsx("h2", { id: `alt-${fachId}`, children: _jsx(Hilfe, { name: "Altpr\u00FCfungen", text: "Altpr\u00FCfungen sind echte Pr\u00FCfungen fr\u00FCherer Jahre. Eine Probepr\u00FCfung rechnest du am St\u00FCck, mit Uhr und Selbstkorrektur.", children: "Altpr\u00FCfungen" }) }), laufend.map((z) => (_jsxs("button", { className: "primaer", onClick: () => onProbe({
                    art: "weiter",
                    probe: z.probe,
                    titel: z.titel ?? "Probeprüfung",
                    pruefung: daten.pruefungen.find((p) => p.id === z.pruefung),
                }), children: [z.phase === "abgegeben"
                        ? "Selbstkorrektur fortsetzen"
                        : "Laufende Probeprüfung fortsetzen", z.titel && ` (${z.titel})`] }, z.probe))), echte.length === 0 && _jsx("p", { className: "gedaempft", children: "Noch keine Altpr\u00FCfungen." }), aufsparen.map((a) => (_jsxs("div", { className: "vorschlag", "data-testid": "aufsparen-vorschlag", children: [_jsxs("span", { className: "klein gedaempft", children: ["Vorschlag ", a.quelle === "bruecke" ? "von Claude" : "vom Tutor", a.t && `, ${new Date(a.t).toLocaleDateString("de-AT", { day: "numeric", month: "numeric" })}`] }), _jsxs("p", { children: [a.pruefungen.map((id) => daten.pruefungen.find((p) => p.id === id)?.titel ?? "Prüfung").join(", "), " als Probe aufsparen.", a.grund && _jsxs("span", { className: "klein gedaempft", children: [" ", a.grund] })] }), _jsxs("p", { className: "zeile", children: [_jsx("button", { className: "primaer", onClick: () => void entscheide(a.vorschlag, true), children: "Aufsparen" }), _jsx("button", { onClick: () => void entscheide(a.vorschlag, false), children: "Nein" })] })] }, a.vorschlag))), vorschlag && vorgeschlagen && (_jsxs("p", { className: "vorschlag", children: [_jsx("span", { children: vorschlagText(vorgeschlagen.datum) }), _jsx("button", { onClick: () => void setzeUnberuehrt(vorgeschlagen.id, true), children: "Zur\u00FCckhalten" }), _jsx("button", { onClick: () => {
                            ausgeblendet.add(vorschlag.pruefung);
                            neuZeichnen((n) => n + 1);
                        }, children: "Alles \u00FCben" })] })), echte.length > 0 && (_jsx("ul", { className: "pruefungen", children: echte.map((p) => (_jsx(PruefungZeile, { p: p, onStart: starte }, p.id))) })), daten.pruefungen.some((p) => p.unberuehrt) && (_jsxs("p", { className: "gedaempft hinweis", children: ["Die unber\u00FChrte Pr\u00FCfung bleibt f\u00FCr die Probepr\u00FCfung zur\u00FCckgehalten.", " ", daten.pruefungen
                        .filter((p) => p.unberuehrt)
                        .map((p) => (_jsx("button", { onClick: () => void setzeUnberuehrt(p.id, false), children: "Doch \u00FCben" }, p.id)))] })), _jsxs("section", { className: "stapel ki-proben", "aria-labelledby": `ki-${fachId}`, children: [_jsx("h3", { id: `ki-${fachId}`, children: _jsx(Hilfe, { name: "KI-Pr\u00FCfungen", text: "Z\u00E4hlen nie als echte Pr\u00FCfung, weder hier noch in \u201EWo die Punkte liegen\u201C.", children: "KI-Pr\u00FCfungen" }) }), kiProben.length > 0 && (_jsx("ul", { className: "pruefungen", children: kiProben.map((p) => (_jsx(PruefungZeile, { p: p, onStart: starte, onBestaetigen: (x) => void bestaetigen(x) }, p.id))) })), _jsx(KiProbeErzeugen, { fachId: fachId, version: version, onFertig: () => void lade() })] }), bereich && _jsx(MiniTests, { fachId: fachId, stand: bereich.mini, onFertig: () => void lade() }), bereich?.ausblick && _jsx(AusblickBlock, { ausblick: bereich.ausblick }), _jsx(Heatmap, { daten: daten }), daten.kaputt.length > 0 && (_jsxs("details", { className: "gedaempft kaputt", children: [_jsx("summary", { children: daten.kaputt.length === 1
                            ? "Eine Prüfungsdatei konnte nicht gelesen werden."
                            : `${daten.kaputt.length} Prüfungsdateien konnten nicht gelesen werden.` }), _jsx("ul", { children: daten.kaputt.map((k) => (_jsx("li", { className: "mono", children: k.pfad }, k.pfad))) })] }))] }));
}
