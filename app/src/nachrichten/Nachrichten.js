import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Formeltext } from "../markdown/Formeltext";
import { nachrichtenAktualisieren, nachrichtenAngebotWeg, nachrichtenAnSetzen, nachrichtenStand, nachrichtenThemaSetzen, nachrichtOeffnen, } from "./befehle";
import "./nachrichten.css";
/** Topics as chips; the same in the view and in the settings. */
export function ThemenChips({ themen, onWechsel, id, }) {
    return (_jsx("div", { className: "nachrichten-themen", id: id, role: "group", "aria-label": "Themen der Nachrichten", children: themen.map((t) => (_jsx("button", { type: "button", className: "nachrichten-chip", "aria-pressed": t.an, onClick: () => onWechsel(t.name, !t.an), children: t.name }, t.name))) }));
}
/**
 * The news line on "Heute". Titles and reasons are foreign text: they go in as React text, and
 * formulas in a title only through KaTeX, which escapes the rest. A network failure shows nothing, the line keeps the last state.
 */
export function Nachrichten() {
    const [stand, setStand] = useState(null);
    const [offen, setOffen] = useState(false);
    function holeNeu() {
        nachrichtenAktualisieren().then(setStand, () => undefined);
    }
    useEffect(() => {
        let aktiv = true;
        nachrichtenStand().then((s) => {
            if (!aktiv)
                return;
            setStand(s);
            if (s.an)
                holeNeu();
        }, () => undefined);
        return () => {
            aktiv = false;
        };
    }, []);
    if (!stand)
        return null;
    if (!stand.an) {
        if (stand.angebot_weg)
            return null;
        return (_jsxs("aside", { className: "nachrichten-angebot", "aria-label": "Nachrichten einschalten", children: [_jsx("p", { children: "Nachrichten aus Physik, Weltall und KI hier anzeigen? Erst dann ruft die App fremde Seiten ab." }), _jsxs("div", { className: "nachrichten-angebot-knoepfe", children: [_jsx("button", { type: "button", onClick: () => {
                                nachrichtenAnSetzen(true).then((s) => {
                                    setStand(s);
                                    holeNeu();
                                }, () => undefined);
                            }, children: "Einschalten" }), _jsx("button", { type: "button", onClick: () => void nachrichtenAngebotWeg().then(setStand, () => undefined), children: "Nein danke" })] })] }));
    }
    const meldungen = stand.meldungen.filter((m) => m.link.startsWith("https://"));
    const alleAus = stand.themen.length > 0 && stand.themen.every((t) => !t.an);
    return (_jsxs("section", { className: "nachrichten", "aria-label": "Nachrichten", children: [_jsxs("div", { className: "nachrichten-kopf", children: [_jsx("h2", { children: "Nachrichten" }), _jsx("button", { type: "button", className: "nachrichten-einstellen", "aria-expanded": offen, "aria-controls": "nachrichten-themen", onClick: () => setOffen(!offen), children: "Einstellen" })] }), offen && (_jsx(ThemenChips, { id: "nachrichten-themen", themen: stand.themen, onWechsel: (thema, an) => {
                    nachrichtenThemaSetzen(thema, an).then((s) => {
                        setStand(s);
                        if (an)
                            holeNeu();
                    }, () => undefined);
                } })), meldungen.length > 0 ? (_jsx("div", { className: "nachrichten-liste", children: meldungen.map((m) => (_jsxs("button", { type: "button", onClick: () => void nachrichtOeffnen(m.link).catch(() => undefined), children: [_jsx("span", { children: _jsx(Formeltext, { text: m.titel }) }), _jsx("small", { children: m.grund })] }, m.link))) })) : (_jsx("p", { className: "nachrichten-leer", children: alleAus ? "Alle Themen sind aus." : "Noch keine Meldungen." }))] }));
}
