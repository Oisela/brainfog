import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { Markdown } from "../markdown/Markdown";
import { tauriWiederholenApi } from "../wiederholen/api";
import { KartenEditor } from "../wiederholen/KartenEditor";
import { ALLE_THEMEN, artText, filtere, standText, themenVon } from "./karten-liste";
import "../wiederholen/wiederholen.css";
/** Rows drawn at once: formulas are not free, and nobody reads 240 lines. */
const STUECK = 60;
/**
 * The cards of a subject: find one, open it, change it. Locked cards are here too, because
 * changing a card is not being asked it; they still wait for stage A before they come.
 */
export function KartenListe({ zeilen, onGeaendert, api = tauriWiederholenApi, stueck = STUECK, heute = null, }) {
    const [suche, setSuche] = useState("");
    const [thema, setThema] = useState(ALLE_THEMEN);
    const [grenze, setGrenze] = useState(stueck);
    const [offen, setOffen] = useState(null);
    const [gespeichert, setGespeichert] = useState(null);
    const [fehler, setFehler] = useState(null);
    async function nimmZurueck() {
        if (!gespeichert)
            return;
        try {
            await api.speichern(gespeichert.id, gespeichert.stand, gespeichert.vorher);
            setGespeichert(null);
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    if (offen) {
        return (_jsx(KartenEditor, { api: api, karte: offen, onGespeichert: (g) => {
                setGespeichert({ ...g, id: offen });
                setOffen(null);
                onGeaendert();
            }, onSchliessen: () => setOffen(null) }));
    }
    const treffer = filtere(zeilen, suche, thema);
    const themen = themenVon(zeilen);
    return (_jsxs("div", { className: "karten-liste", children: [_jsxs("div", { className: "karten-filter", children: [_jsx("input", { type: "search", "aria-label": "Karten suchen", placeholder: "Suchen", value: suche, onChange: (e) => {
                            setSuche(e.target.value);
                            setGrenze(stueck);
                        } }), _jsxs("select", { "aria-label": "Thema", value: thema, onChange: (e) => {
                            setThema(e.target.value);
                            setGrenze(stueck);
                        }, children: [_jsx("option", { value: ALLE_THEMEN, children: "Alle Themen" }), themen.map((t) => (_jsx("option", { value: t.id, children: t.titel }, t.id)))] }), _jsx("span", { className: "klein gedaempft", children: treffer.length === 1 ? "1 Karte" : `${treffer.length} Karten` })] }), gespeichert && (_jsxs("p", { className: "karte-gespeichert klein", role: "status", "data-testid": "karte-gespeichert", children: [_jsx("span", { children: "Gespeichert. Der Lernstand bleibt." }), _jsx("button", { className: "verweis", onClick: () => void nimmZurueck(), children: "R\u00FCckg\u00E4ngig" })] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler })), treffer.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Keine Karte passt." })) : (_jsx("ul", { className: "karten-zeilen", children: treffer.slice(0, grenze).map((z) => (_jsx("li", { children: _jsxs("button", { className: "karten-zeile", "data-testid": "karten-zeile", onClick: () => setOffen(z.id), children: [_jsx(Markdown, { text: z.frage }), _jsx("span", { className: "klein gedaempft", children: [
                                    artText(z.art),
                                    z.thema_titel,
                                    heute ? standText(z, heute) : null,
                                    z.gesperrt ? "ohne bekanntes Thema, kommt nicht dran" : null,
                                    z.bearbeitet ? "bearbeitet" : null,
                                ]
                                    .filter(Boolean)
                                    .join(" · ") })] }) }, z.id))) })), treffer.length > grenze && (_jsx("button", { onClick: () => setGrenze((g) => g + stueck), children: "Mehr zeigen" }))] }));
}
