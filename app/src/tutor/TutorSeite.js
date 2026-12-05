import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { neueId, tauriBrettApi, whiteboardsListe } from "../brett/api";
import { BrettAbspielen } from "../brett/BrettAbspielen";
import { BrettFenster } from "../brett/BrettFenster";
import { BrettFlaeche } from "../brett/BrettFlaeche";
import { chat } from "../brett/chat";
import { usePlanStand } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { PunkteUebersicht } from "../brett/PunkteLeiste";
import { tutorBrett } from "../brett/seite";
import { WhiteboardKopf } from "../brett/Uebersicht";
import { vorschau } from "../brett/vorschau";
import { leeren, werkzeug } from "../brett/werkzeug";
import { meldeSeite } from "../buehne/zustand";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild } from "../design/SymbolBild";
import { istTextfeld } from "../layout/tastatur";
import { freiSteuerung } from "./frei/steuerung";
import { PdfLeiste } from "./PdfLeiste";
import "./tutor-seite.css";
/** Before the tutor sent a board: an empty plane, nothing is saved yet. */
const LEER = { id: "", titel: "Whiteboard", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
/** His tools in the order of the design; the hint says what the pointer does with it. */
const WERKZEUGE = [
    { w: "schieben", name: "Auswählen und schieben", symbol: "zeiger" },
    { w: "zeigen", name: "Zeigen", symbol: "zeigen", tipp: "etwas einkreisen, dann den Tutor fragen" },
    { w: "stift", name: "Stift", symbol: "stift" },
    { w: "text", name: "Text", symbol: "text", tipp: "auf die Fläche klicken und schreiben" },
    { w: "formel", name: "Formel (LaTeX)", symbol: "formel", tipp: "auf die Fläche klicken und LaTeX tippen" },
    { w: "verbinden", name: "Verbinden", symbol: "verbinden", tipp: "von einer Kachel zur anderen ziehen" },
    { w: "radierer", name: "Radierer", symbol: "radierer", tipp: "nimmt weg, was du selbst gelegt hast" },
];
/**
 * The page "Tutor" (0.6, entwuerfe/v0.6/seite): the whiteboard fills it, the toolbar on the left
 * and Hans' bar at the bottom (`HansLeiste`, placed by the shell) float over it. The toolbar only
 * says which tool is taken (`werkzeug`); the board does the work (A4). Only the PDF is pinned: a
 * sidebar the board makes room for (A8, `PdfLeiste`).
 */
export function TutorSeite({ api = tauriBrettApi }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
    useEffect(() => {
        meldeSeite(brett);
        return () => meldeSeite(null);
    }, [brett]);
    // Back from another view (0.8.11, B6): his stop stays, unless he asked something since.
    useEffect(() => {
        if (freiSteuerung.gestoppt === freiSteuerung.runde())
            chat.setze({ angehalten: true });
    }, []);
    // The toolbar is only here: a board elsewhere must not stay in a tool he cannot put down there.
    useEffect(() => () => werkzeug.setze("schieben"), []);
    // Esc puts the tool down, back to the pointer (F30), unless a field takes the key (a draft, the chat).
    useEffect(() => {
        const taste = (e) => e.key === "Escape" && !e.defaultPrevented && !istTextfeld(e.target) && werkzeug.setze("schieben");
        window.addEventListener("keydown", taste);
        return () => window.removeEventListener("keydown", taste);
    }, []);
    const wahl = useSyncExternalStore(werkzeug.abonniere, werkzeug.wahl);
    const tiefe = useSyncExternalStore(werkzeug.abonniere, () => (brett ? werkzeug.tiefe(brett.brett) : 0));
    const [fehler, setFehler] = useState(null);
    // After emptying: how long he can still take it back (WB1), for a few seconds.
    const [leerHinweis, setLeerHinweis] = useState(false);
    useEffect(() => {
        if (!leerHinweis)
            return;
        const t = setTimeout(() => setLeerHinweis(false), 6000);
        return () => clearTimeout(t);
    }, [leerHinweis]);
    // Reads the board fresh, so what the tutor laid a moment ago goes too; one "Rückgängig" brings it all back.
    const leereBrett = async (id) => {
        const stand = await api.lesen(id);
        const weg = [];
        try {
            for (const el of stand.elemente) {
                await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: el.id });
                weg.push(el);
            }
        }
        finally {
            // What went through stays, so taking it back must stay possible.
            const ids = new Set(weg.map((e) => e.id));
            const zurueck = leeren({ ...stand, elemente: weg, verbindungen: stand.verbindungen.filter((v) => ids.has(v.von) || ids.has(v.nach)) }, neueId);
            if (zurueck) {
                werkzeug.merke(id, zurueck.gegenteil);
                setLeerHinweis(true);
            }
        }
    };
    const [cortex, setCortex] = useState(null);
    useEffect(() => {
        setCortex(null);
        if (!brett)
            return;
        let aus = false;
        whiteboardsListe()
            .then((l) => {
            if (!aus)
                setCortex(l.find((w) => w.id === brett.brett)?.cortex || null);
        })
            .catch(() => { });
        return () => {
            aus = true;
        };
    }, [brett?.brett]);
    // A block for a new whiteboard plays from its preview while the tutor still writes it (0.8, N3).
    const vs = useSyncExternalStore(vorschau.abonniere, vorschau.zustand);
    const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
    const neues = vs?.stand.id === "" && laeuft ? vs : null;
    // The board open when that preview came. Is it still the one when the round ends, the new
    // whiteboard never came (block refused): the preview goes, or the old board would play it.
    const vorher = useRef(undefined);
    if (vs?.stand.id !== "")
        vorher.current = undefined;
    else if (vorher.current === undefined)
        vorher.current = brett?.brett ?? null;
    useEffect(() => {
        if (!laeuft && vs?.stand.id === "" && vorher.current === (brett?.brett ?? null))
            vorschau.setze(null);
    }, [laeuft, vs, brett]);
    const pdf = useSyncExternalStore(pdfLeiste.abonniere, pdfLeiste.zustand);
    // A lesson or exercise has its overview at the very top; free mode has its dots in the tutor window (0.7, A5).
    const plan = usePlanStand(brett?.brett ?? null);
    const uebersicht = plan && plan.ablauf !== "frei" ? plan : null;
    return (_jsxs("section", { className: `tutor-whiteboard pdf-${pdf.rand}${pdf.offen ? " pdf-offen" : ""}${uebersicht ? " mit-plan" : ""}`, "aria-label": "Whiteboard", children: [uebersicht && _jsx(PunkteUebersicht, { stand: uebersicht, titel: brett?.titel, cortex: cortex, brett: brett?.brett ?? null }), neues ? _jsx(BrettAbspielen, { stand: neues.stand }) : brett ? _jsx(BrettFenster, { id: brett.brett, api: api }, brett.brett) : _jsx(BrettFlaeche, { stand: LEER }), _jsx(WhiteboardKopf, { api: api, mitte: _jsxs("div", { className: "wb-werkzeuge", role: "toolbar", "aria-label": "Werkzeuge", "aria-orientation": "horizontal", children: [WERKZEUGE.map(({ w, name, symbol, tipp }) => (_jsx("button", { type: "button", className: "mit-symbol", "aria-pressed": w === (brett ? wahl : "schieben"), disabled: !brett && w !== "schieben", "aria-label": name, title: brett || w === "schieben" ? (tipp ? `${name}: ${tipp}` : name) : `${name}: erst, wenn ein Whiteboard offen ist`, 
                            // Taken again, a tool is put down (feedback 1. 12., B5: „Stift abwählen“ kept drawing).
                            onClick: () => werkzeug.setze(w === wahl ? "schieben" : w), children: _jsx(SymbolBild, { name: symbol }) }, w))), _jsx("button", { type: "button", className: "mit-symbol", disabled: !brett || tiefe === 0, "aria-label": "R\u00FCckg\u00E4ngig", title: "R\u00FCckg\u00E4ngig (Strg+Z)", onClick: () => {
                                setFehler(null);
                                if (brett)
                                    werkzeug.zurueck(brett.brett, (e) => api.anhaengen(brett.brett, e)).catch((f) => setFehler(String(f)));
                            }, children: _jsx(SymbolBild, { name: "zurueck" }) }), _jsx("button", { type: "button", className: "mit-symbol", disabled: !brett, "aria-label": "Whiteboard leeren", title: "Whiteboard leeren (danach mit R\u00FCckg\u00E4ngig zur\u00FCckholen)", onClick: () => {
                                setFehler(null);
                                if (brett)
                                    leereBrett(brett.brett).catch((f) => setFehler(String(f)));
                            }, children: _jsx(SymbolBild, { name: "papierkorb" }) })] }) }), leerHinweis && !fehler && (_jsx("p", { className: "brett-hinweis", role: "status", children: "Whiteboard geleert. R\u00FCckg\u00E4ngig m\u00F6glich bis Neustart." })), fehler && (_jsx("p", { className: "brett-hinweis fehler", role: "alert", children: fehler })), _jsx(PdfLeiste, { brett: brett?.brett ?? null }), _jsx("div", { className: "wb-rand", "data-testid": "wb-rand", children: _jsx(Steckplatz, { platz: "rand", brett: brett?.brett ?? null }) })] }));
}
