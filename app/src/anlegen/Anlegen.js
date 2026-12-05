import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { HILFSMITTEL_MODI } from "../ansichten/pruefungen-darstellung";
import { Hilfe } from "../design/Hilfe";
import { dateiRolle, frage, schritte, standardTitel } from "./ablauf";
import { tauriAnlegenApi } from "./api";
import { Bestand } from "./Bestand";
import "./anlegen.css";
const LEER = { titel: "", termin: "", prof: "", modus: "", hilfsmittel: "", lernbeginn: "" };
/**
 * Sets up an exam or a field, one question at a time. Every answer is written at once, so leaving
 * loses nothing, and every answer can be taken back: no dialog asks before anything happens.
 */
export function Anlegen({ art, api = tauriAnlegenApi, onFertig, onAbbrechen, }) {
    const [index, setIndex] = useState(0);
    const [fach, setFach] = useState(null);
    const [werte, setWerte] = useState(LEER);
    const [dateien, setDateien] = useState([]);
    const [verlauf, setVerlauf] = useState([]);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const liste = schritte(art);
    const schritt = liste[index];
    const rolle = dateiRolle(schritt);
    const letzte = verlauf[verlauf.length - 1];
    async function gesichert(tue) {
        if (laeuft)
            return;
        setLaeuft(true);
        try {
            await tue();
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    const weiter = () => setIndex((i) => Math.min(i + 1, liste.length - 1));
    function merke(text, zurueck) {
        setVerlauf((v) => [...v, { text, index, zurueck }]);
    }
    /** Writes the answer to the question on screen, if there is one, and goes on. */
    function antworten(ohneAntwort = false) {
        return gesichert(async () => {
            if (schritt === "titel") {
                const titel = (ohneAntwort ? "" : werte.titel).trim() || standardTitel(art);
                const id = await api.fachAnlegen(titel, art === "pruefung");
                setFach(id);
                merke(`„${titel}“ ist angelegt.`, async () => {
                    await api.fachZuruecknehmen(id);
                    setFach(null);
                });
            }
            else if (fach && !ohneAntwort) {
                await antwortSchreiben(fach);
            }
            weiter();
        });
    }
    async function antwortSchreiben(f) {
        if (schritt === "termin" && werte.termin) {
            await api.terminSetzen(f, werte.termin);
            merke("Der Termin ist eingetragen.", () => api.terminSetzen(f, ""));
        }
        else if (schritt === "prof" && werte.prof.trim()) {
            await api.prueferSetzen(f, werte.prof.trim());
            merke("Der Prüfer ist eingetragen.", () => api.prueferSetzen(f, ""));
        }
        else if (schritt === "hilfsmittel" && (werte.modus || werte.hilfsmittel.trim())) {
            await api.hilfsmittelSetzen(f, werte.modus || null, werte.hilfsmittel.trim() || null);
            merke("Die Hilfsmittel sind eingetragen.", () => api.hilfsmittelSetzen(f, null, null));
        }
        else if (schritt === "lernbeginn" && werte.lernbeginn) {
            await api.lernbeginnSetzen(f, werte.lernbeginn);
            merke("Der Lernbeginn ist eingetragen.", () => api.lernbeginnSetzen(f, ""));
        }
    }
    function dateienHolen() {
        return gesichert(async () => {
            if (!fach || !rolle)
                return;
            const neu = [];
            try {
                for (const pfad of await api.dateienWaehlen()) {
                    const d = await api.dateiAufnehmen(fach, rolle, pfad);
                    if (d.neu)
                        neu.push(d);
                }
            }
            finally {
                // What came in before a broken file stays, and stays undoable.
                if (neu.length > 0) {
                    setDateien((alt) => [...alt, ...neu]);
                    merke(neu.length === 1 ? `${neu[0].datei} ist dabei.` : `${neu.length} Dateien sind dabei.`, async () => {
                        for (const d of neu)
                            await api.dateiZuruecknehmen(d.quelle, d.kopiert);
                        setDateien((alt) => alt.filter((d) => !neu.includes(d)));
                    });
                }
            }
        });
    }
    function rueckgaengig() {
        return gesichert(async () => {
            if (!letzte)
                return;
            await letzte.zurueck();
            setVerlauf((v) => v.slice(0, -1));
            setIndex(letzte.index);
        });
    }
    function absenden(e) {
        e.preventDefault();
        void antworten();
    }
    const feld = (name) => ({
        value: werte[name],
        onChange: (e) => setWerte((w) => ({ ...w, [name]: e.target.value })),
    });
    return (_jsxs("section", { className: "ansicht anlegen", "data-testid": "anlegen", children: [_jsxs("header", { className: "ansicht-kopf", children: [_jsx("h1", { children: art === "pruefung" ? "Neue Prüfung" : "Neuer Bereich" }), _jsxs("span", { className: "klein gedaempft", children: [index + 1, " von ", liste.length] })] }), schritt === "bestand" ? (_jsxs("div", { className: "anlegen-schritt", children: [_jsx("h2", { children: frage(schritt, art) }), fach && _jsx(Bestand, { fachId: fach, pruefung: art === "pruefung", api: api }), _jsx("div", { className: "anlegen-knoepfe", children: _jsx("button", { className: "primaer", onClick: () => fach && onFertig(fach), children: art === "pruefung" ? "Zum Fach" : "Zum Bereich" }) })] })) : rolle ? (_jsxs("div", { className: "anlegen-schritt", children: [_jsx(Hilfe, { name: "Dateien", text: _jsxs(_Fragment, { children: ["PDFs bleiben au\u00DFerhalb von Git. Liegt eine Datei schon in deinem PDF-Ordner, bleibt sie dort, sonst kommt eine Kopie nach ", _jsx("span", { className: "mono", children: "quellen/dateien/" }), "."] }), children: _jsx("h2", { children: frage(schritt, art) }) }), _jsx("ul", { className: "liste-schlicht", "aria-label": "Dateien", children: dateien.map((d) => (_jsx("li", { children: d.datei }, d.quelle))) }), _jsxs("div", { className: "anlegen-knoepfe", children: [_jsx("button", { disabled: laeuft, onClick: () => void dateienHolen(), children: "Dateien w\u00E4hlen" }), _jsx("button", { className: "primaer", disabled: laeuft, onClick: weiter, children: "Weiter" })] })] })) : (_jsxs("form", { className: "anlegen-schritt", onSubmit: absenden, children: [_jsx("h2", { children: frage(schritt, art) }), schritt === "titel" && _jsx("input", { "aria-label": frage(schritt, art), autoFocus: true, ...feld("titel") }), schritt === "termin" && _jsx("input", { type: "date", "aria-label": "Pr\u00FCfungstermin", ...feld("termin") }), schritt === "prof" && _jsx("input", { "aria-label": "Erster Pr\u00FCfer", ...feld("prof") }), schritt === "lernbeginn" && _jsx("input", { type: "date", "aria-label": "Lernbeginn", ...feld("lernbeginn") }), schritt === "hilfsmittel" && (_jsxs(_Fragment, { children: [_jsxs("select", { "aria-label": "Art der Hilfsmittel", ...feld("modus"), children: [_jsx("option", { value: "", children: "Nicht angegeben" }), HILFSMITTEL_MODI.map((m) => (_jsx("option", { value: m.modus, children: m.text }, m.modus)))] }), _jsx("input", { "aria-label": "Hilfsmittel genauer", placeholder: "z. B. A4 handschriftlich, Taschenrechner", ...feld("hilfsmittel") })] })), _jsxs("div", { className: "anlegen-knoepfe", children: [_jsx("button", { type: "submit", className: "primaer", disabled: laeuft, children: "Weiter" }), _jsx("button", { type: "button", disabled: laeuft, onClick: () => void antworten(true), children: "\u00DCberspringen" })] })] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler })), letzte && (_jsxs("p", { className: "anlegen-zuletzt klein", role: "status", children: [_jsx("span", { children: letzte.text }), _jsx("button", { className: "verweis", disabled: laeuft, onClick: () => void rueckgaengig(), children: "R\u00FCckg\u00E4ngig" })] })), verlauf.length === 0 && (_jsx("button", { className: "verweis klein", onClick: onAbbrechen, children: "Abbrechen" })), verlauf.length > 0 && fach && schritt !== "bestand" && (_jsx("button", { className: "verweis klein", onClick: () => onFertig(fach), children: "Sp\u00E4ter weiter" }))] }));
}
