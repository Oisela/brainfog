import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { neuAbgehakt, neuAbhaken } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { useNavigation } from "../layout/navigation";
import { useAppVersion } from "../update/appVersion";
import { feedbackZu, gemerktOffen, merkeOffen, offeneAusgaben, zeige, zielAuf } from "./logik";
import "./neu.css";
/** One novelty: tick it off, read it, go there, say something about it. */
function NeuZeile({ n, version, onAbhaken, onSeite }) {
    const nav = useNavigation();
    const zeile = useRef(null);
    const ziel = zielAuf(n.ziel);
    return (_jsxs("li", { ref: zeile, "data-id": n.id, children: [_jsx("input", { type: "checkbox", checked: false, "aria-label": `Abhaken: ${n.titel}`, title: "Abhaken: Der Eintrag verschwindet aus der Liste.", onChange: () => onAbhaken(n, zeile.current) }), _jsxs("div", { className: "neu-text", children: [_jsx("span", { className: "neu-titel", children: n.titel }), _jsx("span", { className: "klein gedaempft", children: n.satz })] }), _jsxs("span", { className: "neu-knoepfe", children: [ziel && (_jsx("button", { type: "button", "aria-label": `Zeigen: ${n.titel}`, onClick: () => zeige(ziel, nav, onSeite), children: "Zeigen" })), _jsx("button", { type: "button", "aria-label": `Feedback zu: ${n.titel}`, onClick: () => feedbackZu(n, version, zeile.current), children: "Feedback" })] })] }));
}
/**
 * Einstellungen › Über: everything new that is not ticked off yet, old releases included.
 * Ticks live in the vault, so they outlast updates; open or closed is remembered per device.
 */
export function WasIstNeu({ onSeite }) {
    const version = useAppVersion();
    const [offen, setOffen] = useState(gemerktOffen);
    const [abgehakt, setAbgehakt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const knopf = useRef(null);
    const liste = useRef(null);
    useEffect(() => {
        let aktiv = true;
        neuAbgehakt().then((ids) => aktiv && setAbgehakt(new Set(ids)), (e) => {
            if (!aktiv)
                return;
            // The list itself comes with the app; only the ticks could not be read.
            setAbgehakt(new Set());
            setFehler(`Abgehakte Einträge ließen sich nicht lesen: ${fehlerText(e)}`);
        });
        return () => {
            aktiv = false;
        };
    }, []);
    if (!abgehakt)
        return null;
    const ausgaben = offeneAusgaben(version, abgehakt);
    const anzahl = ausgaben.reduce((summe, a) => summe + a.eintraege.length, 0);
    async function hakeAb(n, zeile) {
        // The row goes away with its checkbox: keep a keyboard user in the list.
        const haken = [...(liste.current?.querySelectorAll('input[type="checkbox"]') ?? [])];
        const danach = haken[haken.indexOf(zeile.querySelector("input")) + 1] ?? knopf.current;
        try {
            const ids = await neuAbhaken(n.id);
            setFehler(null);
            danach?.focus();
            setAbgehakt(new Set(ids));
        }
        catch (e) {
            setFehler(`Nicht abgehakt: ${fehlerText(e)}`);
        }
    }
    async function hakeAlleAb() {
        if (laeuft)
            return;
        const offeneIds = ausgaben.flatMap((a) => a.eintraege.map((n) => n.id));
        if (offeneIds.length === 0)
            return;
        setLaeuft(true);
        let letzteIds = null;
        try {
            for (const id of offeneIds) {
                letzteIds = await neuAbhaken(id);
            }
            setFehler(null);
        }
        catch (e) {
            setFehler(`Nicht abgehakt: ${fehlerText(e)}`);
        }
        finally {
            if (letzteIds) {
                setAbgehakt(new Set(letzteIds));
            }
            setLaeuft(false);
        }
    }
    function klappe() {
        merkeOffen(!offen);
        setOffen(!offen);
    }
    if (anzahl === 0 && !fehler) {
        return (_jsx("p", { className: "was-ist-neu klein gedaempft", "data-testid": "was-ist-neu-leer", children: "Was ist neu: alles abgehakt." }));
    }
    return (_jsxs("div", { className: "was-ist-neu", children: [_jsxs("div", { className: "was-ist-neu-kopf", children: [_jsxs("button", { ref: knopf, type: "button", "aria-expanded": offen, "aria-controls": "was-ist-neu-liste", "data-testid": "was-ist-neu", onClick: klappe, children: [offen ? "Was ist neu einklappen" : "Was ist neu", " ", _jsxs("span", { className: "gedaempft", children: ["(", anzahl, ")"] })] }), offen && anzahl > 0 && (_jsx("button", { type: "button", "data-testid": "was-ist-neu-alle", disabled: laeuft, title: "Alle Eintr\u00E4ge abhaken: Die Liste wird geleert.", onClick: () => void hakeAlleAb(), children: "Alle abhaken" }))] }), fehler && (_jsx("p", { className: "fehler klein", role: "status", children: fehler })), offen && (_jsx("div", { id: "was-ist-neu-liste", ref: liste, children: ausgaben.map((a) => (_jsxs("section", { "aria-label": `Neu in v${a.version}`, children: [_jsxs("h3", { className: "neu-version", children: ["Neu in ", _jsxs("span", { className: "mono", children: ["v", a.version] })] }), _jsx("ul", { className: "neu-liste", children: a.eintraege.map((n) => (_jsx(NeuZeile, { n: n, version: a.version, onAbhaken: (e, z) => void hakeAb(e, z), onSeite: onSeite }, n.id))) })] }, a.version))) }))] }));
}
