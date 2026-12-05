import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { obersterDialog } from "../design/Dialog";
import { notizSeiteAnlegen, notizWiederherstellen } from "../api";
import { lies, schreib } from "../einstellungen/speicher";
import { useNavigation } from "../layout/navigation";
import { gedanken } from "../sprache/gedanke";
import { notizBestand, useNotizBestand } from "./bestand";
import { NotizenUebersicht } from "./NotizenUebersicht";
import { NotizLeiste } from "./NotizLeiste";
import { notizWechsler } from "./Schnellwechsler";
import { SCHMAL, Seite } from "./Seite";
import { TabLeiste } from "./TabLeiste";
import { notizTabs, useNotizTabs } from "./tabs";
import "./notizen.css";
const SICHT_KEY = "lern.notizen.sicht";
const ORDNER_KEY = "lern.notizen.ordner";
const GLIEDERUNG_KEY = "lern.notizen.gliederung";
/** A plain letter as a shortcut: not while typing, not with a modifier, not held down. */
export function buchstabe(e) {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey)
        return null;
    const el = e.target;
    if (el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])"))
        return null;
    return e.key.length === 1 ? e.key.toLowerCase() : null;
}
/**
 * "Notizen": the open notes as tabs, one of them as a whole page, or the overview of all notes.
 * As in entwuerfe/gesamt (UI-G-8): one sheet with the tabs on top; the folders (U) from the left
 * and the outline (L) from the right only on request, so little stands on screen at once.
 */
export function Notizen() {
    const { leistenKlick, oeffneFach } = useNavigation();
    const { liste, faecher, fehler } = useNotizBestand();
    const { tabs, aktiv } = useNotizTabs();
    // The note just deleted: undo stands right there, without any question before it.
    const [weg, setWeg] = useState(null);
    const [zurueckFehler, setZurueckFehler] = useState(null);
    const [sicht, setSicht] = useState(() => (lies(SICHT_KEY) === "faecher" ? "faecher" : "ordner"));
    const [ordner, setOrdner] = useState(() => lies(ORDNER_KEY) === "1");
    const [gliederung, setGliederung] = useState(() => lies(GLIEDERUNG_KEY) === "1");
    function zeigeOrdner(an) {
        setOrdner(an);
        schreib(ORDNER_KEY, an ? "1" : "0");
    }
    function zeigeGliederung(an) {
        setGliederung(an);
        schreib(GLIEDERUNG_KEY, an ? "1" : "0");
    }
    const umschalten = useRef({ ordner: () => { }, gliederung: () => { } });
    umschalten.current = { ordner: () => zeigeOrdner(!ordner), gliederung: () => zeigeGliederung(!gliederung) };
    useEffect(() => {
        function onTaste(e) {
            if (obersterDialog())
                return;
            const k = buchstabe(e);
            if (k === "u")
                umschalten.current.ordner();
            else if (k === "l")
                umschalten.current.gliederung();
            else
                return;
            e.preventDefault();
        }
        window.addEventListener("keydown", onTaste);
        return () => window.removeEventListener("keydown", onTaste);
    }, []);
    const ersterKlick = useRef(leistenKlick);
    useEffect(() => {
        if (leistenKlick !== ersterKlick.current)
            notizTabs.uebersicht();
    }, [leistenKlick]);
    // A thought can land while the list is open; the bar that stored it sits outside this view.
    const gesammelt = useSyncExternalStore(gedanken.abonniere, () => gedanken.zustand().gesammelt);
    useEffect(() => {
        void notizBestand.laden();
    }, [gesammelt]);
    useEffect(() => {
        void notizBestand.ladeFaecher();
    }, []);
    // A tab of last time whose note the list knows is an ordinary tab: its way back is the overview.
    useEffect(() => {
        if (!liste)
            return;
        const da = new Set(liste.notizen.map((n) => n.id));
        notizTabs.bestaetige((id) => da.has(id));
    }, [liste]);
    function titelVon(id) {
        const n = liste?.notizen.find((x) => x.id === id);
        return n ? n.titel || "Ohne Titel" : "…";
    }
    function waehleSicht(s) {
        setSicht(s);
        schreib(SICHT_KEY, s);
    }
    async function anlegen(titel, ziel) {
        const n = await notizSeiteAnlegen(titel, ziel.fach, ziel.thema ? [ziel.thema] : [], []);
        setWeg(null);
        notizTabs.oeffne(n.id);
        void notizBestand.laden();
    }
    async function wiederherstellen(id) {
        setWeg(null);
        setZurueckFehler(null);
        try {
            await notizWiederherstellen(id);
        }
        catch (e) {
            setZurueckFehler(String(e));
        }
        void notizBestand.laden();
    }
    function reiter(rechts) {
        return (_jsx(TabLeiste, { tabs: tabs, aktiv: aktiv, titelVon: titelVon, onWaehle: (id) => notizTabs.aktiviere(id), onSchliesse: (id) => notizTabs.schliesse(id), links: _jsxs("button", { type: "button", className: "klein", "aria-pressed": ordner, "data-testid": "notizen-ordner-knopf", onClick: () => zeigeOrdner(!ordner), children: ["Ordner ", _jsx("kbd", { children: "U" })] }), aktionen: rechts }));
    }
    const inhalt = aktiv ? (_jsx(Seite, { id: aktiv, faecher: faecher, stillBeiFehlen: notizTabs.ausDemLetztenMal(aktiv), 
        // A tab of last time that cannot be shown closes; any other returns to the overview.
        onZurueck: () => (notizTabs.ausDemLetztenMal(aktiv) ? notizTabs.schliesse(aktiv) : notizTabs.uebersicht()), onOeffne: (id) => notizTabs.oeffne(id), onGeloescht: (titel) => {
            setWeg({ id: aktiv, titel });
            notizTabs.schliesse(aktiv);
            notizTabs.uebersicht();
            void notizBestand.laden();
        }, onTitelGeaendert: () => void notizBestand.laden(), kopf: (rechts) => reiter(rechts), gliederung: gliederung, onGliederung: () => zeigeGliederung(!gliederung), onSuche: notizWechsler.oeffne }, aktiv)) : (_jsxs(NotizenUebersicht, { liste: liste, faecher: faecher, sicht: sicht, onSicht: waehleSicht, onOeffne: (id) => notizTabs.oeffne(id), onAnlegen: anlegen, onWiederherstellen: (id) => void wiederherstellen(id), children: [weg && (_jsxs("p", { className: "notiz-rueckgaengig klein", role: "status", "data-testid": "notiz-rueckgaengig", children: [_jsxs("span", { children: ["\u201E", weg.titel, "\u201C liegt im Papierkorb."] }), _jsx("button", { className: "verweis", onClick: () => void wiederherstellen(weg.id), children: "R\u00FCckg\u00E4ngig" })] })), (zurueckFehler ?? fehler) && (_jsx("p", { className: "klein fehler", role: "alert", children: zurueckFehler ?? fehler }))] }));
    return (_jsxs("div", { className: "notizen-flaeche", "data-seite": aktiv ? "offen" : undefined, "data-ordner": ordner ? "" : undefined, children: [ordner && (_jsxs("aside", { className: "notizen-baum-spalte", "aria-label": "Ordner", "data-testid": "notizen-ordner", children: [_jsxs("button", { type: "button", className: "notizen-zu klein", onClick: () => zeigeOrdner(false), children: ["Zur\u00FCck zur Seite ", _jsx("kbd", { children: "U" })] }), _jsx(NotizLeiste
                    // Narrow, the folders lie over the page: an opened note should be seen.
                    , { 
                        // Narrow, the folders lie over the page: an opened note should be seen.
                        onZeige: () => window.matchMedia?.(SCHMAL).matches && zeigeOrdner(false), onFachSeite: (fach) => oeffneFach({ fach }), onSuche: notizWechsler.oeffne })] })), _jsx("div", { className: "notizen-inhalt", children: aktiv ? (inhalt) : (_jsxs("div", { className: "notiz-bogen", children: [reiter(null), inhalt] })) })] }));
}
