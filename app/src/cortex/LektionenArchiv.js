import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { lektionenArchivieren, lektionenArchivListe, } from "./fachApi";
// Archive of a subject (0.8.22, #1103): archive the lessons of the whole subject or one topic,
// see what is archived, bring it back. Nothing is deleted; the lessons only leave the lists.
const GANZES_FACH = "";
function anzahlText(n) {
    return `${n} ${n === 1 ? "Lektion" : "Lektionen"}`;
}
export function LektionenArchiv({ fach, themen, onGeaendert, }) {
    const [liste, setListe] = useState([]);
    const [stand, setStand] = useState(0);
    const [wahl, setWahl] = useState(GANZES_FACH);
    const [frage, setFrage] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let lebt = true;
        lektionenArchivListe(fach).then((z) => lebt && setListe(z), (e) => lebt && setFehler(String(e)));
        return () => {
            lebt = false;
        };
    }, [fach, stand]);
    const ziel = () => (wahl === GANZES_FACH ? {} : { thema: wahl });
    async function ausfuehren(arbeit) {
        try {
            const r = await arbeit();
            setFehler(null);
            return r;
        }
        catch (e) {
            setFehler(String(e));
            return undefined;
        }
    }
    async function frageStellen() {
        const t = await ausfuehren(() => lektionenArchivieren(fach, ziel(), true, true));
        if (t)
            setFrage(t);
    }
    async function archivieren() {
        if (await ausfuehren(() => lektionenArchivieren(fach, ziel(), true, false))) {
            setFrage(null);
            setStand((n) => n + 1);
            onGeaendert();
        }
    }
    async function zurueckholen(lektionen) {
        if (await ausfuehren(() => lektionenArchivieren(fach, { lektionen }, false, false))) {
            setStand((n) => n + 1);
            onGeaendert();
        }
    }
    return (_jsxs("section", { className: "fach-archiv", "aria-label": "Archiv", "data-testid": "lektionen-archiv", children: [_jsx("h2", { children: "Archiv" }), _jsx("p", { className: "klein gedaempft", children: "Archivierte Lektionen verschwinden aus Listen, Heute und Plan. Nichts wird gel\u00F6scht, dein Lernstand bleibt, und du holst sie jederzeit zur\u00FCck." }), _jsxs("div", { className: "zeile-knoepfe", children: [_jsx("label", { className: "klein", htmlFor: "archiv-wahl", children: "Archivieren:" }), _jsxs("select", { id: "archiv-wahl", value: wahl, onChange: (e) => {
                            setWahl(e.target.value);
                            setFrage(null);
                        }, children: [_jsx("option", { value: GANZES_FACH, children: "ganzes Fach" }), themen.map((t) => (_jsxs("option", { value: t.id, children: ["Thema: ", t.titel] }, t.id)))] }), _jsx("button", { onClick: () => void frageStellen(), children: "Archivieren \u2026" })] }), frage && (_jsxs("div", { className: "rahmen", role: "group", "aria-label": "Archivieren best\u00E4tigen", "data-testid": "archiv-frage", children: [frage.length === 0 ? (_jsx("p", { children: "Hier gibt es keine Lektion zum Archivieren." })) : (_jsxs(_Fragment, { children: [_jsxs("p", { children: [anzahlText(frage.length), " archivieren? Sie bleiben im Vault und lassen sich zur\u00FCckholen."] }), _jsxs("ul", { className: "klein", children: [frage.slice(0, 5).map((t) => (_jsx("li", { children: t.titel }, t.id))), frage.length > 5 && _jsxs("li", { children: ["\u2026 und ", frage.length - 5, " weitere"] })] })] })), _jsxs("div", { className: "zeile-knoepfe", children: [frage.length > 0 && _jsx("button", { onClick: () => void archivieren(), children: "Archivieren" }), _jsx("button", { onClick: () => setFrage(null), children: "Abbrechen" })] })] })), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("h3", { className: "klein gedaempft", children: ["Archiviert (", liste.length, ")"] }), liste.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Nichts archiviert." })) : (_jsxs(_Fragment, { children: [_jsx("ul", { className: "posten", "data-testid": "archiv-liste", children: liste.map((z) => (_jsxs("li", { children: [_jsxs("span", { children: [z.titel, z.thema_titel && _jsxs("span", { className: "klein gedaempft", children: [" \u00B7 ", z.thema_titel] })] }), " ", _jsx("button", { className: "verweis", onClick: () => void zurueckholen([z.id]), children: "Zur\u00FCckholen" })] }, z.id))) }), _jsx("button", { onClick: () => void zurueckholen(liste.map((z) => z.id)), children: "Alle zur\u00FCckholen" })] }))] }));
}
