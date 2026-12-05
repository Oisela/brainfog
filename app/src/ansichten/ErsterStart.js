import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { VerbindungTesten } from "../tutor/VerbindungTesten";
import { neueVerbindung, tauriVerbindungenApi } from "../tutor/verbindungen";
import { claudeBereit, dateienApi, nurClaude } from "./ersterStartLogik";
import "./erster-start.css";
const name = (pfad) => pfad.split(/[\\/]/).filter(Boolean).at(-1) ?? pfad;
/**
 * The first start in three pages: the folders that are vaults, which top-level folders are Cortex,
 * then Claude. Everything is stored as it is chosen (the core writes the log); only the Cortex
 * ticks wait for "Weiter", so "Keine" can undo "Alle".
 */
export function ErsterStart({ seite: start = 1, onFertig, api = dateienApi, verbindungen = tauriVerbindungenApi }) {
    const [seite, setSeite] = useState(start);
    const [gewaehlt, setGewaehlt] = useState([]);
    const [anderswo, setAnderswo] = useState([]);
    const [ordner, setOrdner] = useState({});
    const [cortex, setCortex] = useState(new Set());
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    // A folder set up elsewhere goes from the shared log, so on every device: that takes a second click.
    const [frage, setFrage] = useState(null);
    useEffect(() => {
        if (start === 1)
            api.vaults().then((v) => setAnderswo(v.filter((d) => !d.pfad)), () => { });
    }, [api, start]);
    async function hinzufuegen() {
        const pfad = await open({ directory: true, title: "Ordner als Vault wählen" });
        if (typeof pfad !== "string")
            return;
        try {
            const e = await api.einrichten(pfad);
            setGewaehlt((g) => [...g.filter((x) => x.id !== e.id), { ...e, pfad }]);
            setAnderswo((a) => a.filter((d) => d.id !== e.id));
            setFehler(null);
        }
        catch (e) {
            setFehler(`Ordner konnte nicht hinzugefügt werden: ${String(e)}`);
        }
    }
    async function entfernen(id) {
        try {
            await api.entfernen(id);
            setGewaehlt((g) => g.filter((x) => x.id !== id));
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function weiterZuCortex() {
        if (nurClaude(gewaehlt))
            return setSeite(3);
        setLaeuft(true);
        try {
            const neu = gewaehlt.filter((g) => !g.schon_bekannt);
            const listen = await Promise.all(neu.map((g) => api.ordner(g.id)));
            setOrdner(Object.fromEntries(neu.map((g, i) => [g.id, listen[i]])));
            setFehler(null);
            setSeite(2);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    async function cortexSetzen() {
        setLaeuft(true);
        try {
            // Only folders still on the page: a vault removed after going back takes its ticks along.
            for (const k of alle.filter((x) => cortex.has(x))) {
                const [id, o] = JSON.parse(k);
                await api.cortex(id, o);
            }
            setFehler(null);
            setSeite(3);
        }
        catch (e) {
            setFehler(`Cortex konnte nicht gesetzt werden: ${String(e)}`);
        }
        finally {
            setLaeuft(false);
        }
    }
    const alle = Object.entries(ordner).flatMap(([id, liste]) => liste.map((o) => JSON.stringify([id, o])));
    const umschalten = (k) => setCortex((c) => {
        const n = new Set(c);
        if (!n.delete(k))
            n.add(k);
        return n;
    });
    return (_jsxs("main", { className: "start erster-start", "data-testid": `erster-start-${seite}`, children: [start === 1 && _jsxs("p", { className: "etikett", children: ["Schritt ", seite, " von 3"] }), seite === 1 && (_jsxs(_Fragment, { children: [_jsx("h1", { children: "Wo sind deine Vaults?" }), gewaehlt.length > 0 && (_jsx("ul", { className: "es-liste", children: gewaehlt.map((g) => (_jsxs("li", { children: [_jsx("span", { className: "mono", children: g.pfad }), g.schon_bekannt && _jsx("span", { className: "gedaempft klein", children: "schon eingerichtet" }), frage === g.id ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", onClick: () => void entfernen(g.id), children: "Auf allen Ger\u00E4ten entfernen" }), _jsx("button", { type: "button", onClick: () => setFrage(null), children: "Behalten" })] })) : (_jsx("button", { type: "button", onClick: () => (g.schon_bekannt ? setFrage(g.id) : void entfernen(g.id)), "aria-label": `${name(g.pfad)} entfernen`, children: "Entfernen" }))] }, g.id))) })), anderswo.length > 0 && (_jsxs("p", { className: "gedaempft klein", children: ["Auf einem anderen Ger\u00E4t eingerichtet: ", anderswo.map((d) => d.name).join(", "), ". W\u00E4hle hier seinen Ordner."] })), _jsx("p", { children: _jsx("button", { type: "button", onClick: () => void hinzufuegen(), autoFocus: true, children: "Ordner hinzuf\u00FCgen" }) }), _jsx(Fuss, { fehler: fehler, children: _jsx("button", { type: "button", className: "primaer", disabled: gewaehlt.length === 0 || laeuft, onClick: () => void weiterZuCortex(), children: "Weiter" }) })] })), seite === 2 && (_jsxs(_Fragment, { children: [_jsx("h1", { children: "Welche Ordner sind Cortex?" }), _jsxs("p", { className: "zeile-knoepfe", children: [_jsx("button", { type: "button", onClick: () => setCortex(new Set(alle)), children: "Alle" }), _jsx("button", { type: "button", onClick: () => setCortex(new Set()), children: "Keine" })] }), gewaehlt
                        .filter((g) => ordner[g.id])
                        .map((g) => (_jsxs("section", { "aria-labelledby": `es-${g.id}`, children: [_jsx("h2", { id: `es-${g.id}`, children: name(g.pfad) }), ordner[g.id].length === 0 ? (_jsx("p", { className: "gedaempft", children: "Keine Ordner auf der obersten Ebene." })) : (_jsx("ul", { className: "es-liste", children: ordner[g.id].map((o) => {
                                    const k = JSON.stringify([g.id, o]);
                                    return (_jsx("li", { children: _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: cortex.has(k), onChange: () => umschalten(k) }), o] }) }, o));
                                }) }))] }, g.id))), _jsxs(Fuss, { fehler: fehler, children: [_jsx("button", { type: "button", onClick: () => setSeite(1), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", disabled: laeuft, onClick: () => void cortexSetzen(), children: "Weiter" })] })] })), seite === 3 && (_jsx(ClaudeVerbinden, { api: verbindungen, onFertig: (ok) => onFertig(gewaehlt.map((g) => g.id), ok) }))] }));
}
function Fuss({ fehler, children }) {
    return (_jsxs(_Fragment, { children: [fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), _jsx("p", { className: "zeile-knoepfe es-fuss", children: children })] }));
}
/** Subscription and API key side by side, each with its state. Skippable: "Fertig" always works. */
function ClaudeVerbinden({ api, onFertig }) {
    const [stand, setStand] = useState(null);
    const [key, setKey] = useState("");
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        api.lesen().then(setStand, (e) => setFehler(String(e)));
    }, [api]);
    /** The connection of `art`, created first if there is none; the free tutor takes it if it has none. */
    async function verbindung(s, art) {
        const da = s.daten.verbindungen.find((v) => v.art === art);
        if (da)
            return da;
        const wahl = s.arten.find((a) => a.art === art);
        if (!wahl)
            throw new Error("Diese Art ist in dieser Fassung der App nicht eingebaut.");
        const v = neueVerbindung(wahl, s.daten.verbindungen);
        const d = s.daten;
        await api.speichern({ ...d, verbindungen: [...d.verbindungen, v], tutoren: { ...d.tutoren, frei: d.tutoren.frei ?? v.id } });
        return v;
    }
    async function verbinde(art, schluessel) {
        if (!stand)
            return;
        try {
            const v = await verbindung(stand, art);
            if (schluessel)
                await api.keySetzen(v.id, schluessel);
            setStand(await api.lesen());
            setKey("");
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const zustand = (art) => stand && claudeBereit(stand, art) ? (_jsx("span", { className: "status status-geloest", children: "Verbunden" })) : (_jsx("span", { className: "status status-offen", children: "Nicht verbunden" }));
    const abo = stand?.arten.some((a) => a.art === "claude-abo") ?? false;
    const aboDa = stand?.daten.verbindungen.some((v) => v.art === "claude-abo") ?? false;
    return (_jsxs(_Fragment, { children: [_jsx("h1", { children: "Claude verbinden" }), stand?.kaputt ? (_jsxs("p", { className: "fehler", children: ["Die Verbindungen lassen sich nicht lesen (", stand.kaputt, "). Lege sie unter Einstellungen \u203A Verbindungen neu an."] })) : (_jsxs("div", { className: "es-wahl", children: [_jsxs("section", { className: "karte stapel", "aria-labelledby": "es-abo", children: [_jsx("h2", { id: "es-abo", children: "Abo" }), zustand("claude-abo"), aboDa && _jsx(Testen, { api: api, stand: stand, art: "claude-abo" }), !stand || aboDa ? null : abo ? (_jsx("button", { type: "button", onClick: () => void verbinde("claude-abo"), children: "Abo verbinden" })) : (_jsx("p", { className: "gedaempft klein", children: "In dieser Fassung der App nicht eingebaut." }))] }), _jsxs("section", { className: "karte stapel", "aria-labelledby": "es-api", children: [_jsx("h2", { id: "es-api", children: "API-Schl\u00FCssel" }), zustand("anthropic-api"), stand && claudeBereit(stand, "anthropic-api") && _jsx(Testen, { api: api, stand: stand, art: "anthropic-api" }), stand && !claudeBereit(stand, "anthropic-api") && (_jsxs("form", { className: "zeile-knoepfe", onSubmit: (e) => {
                                    e.preventDefault();
                                    if (key.trim())
                                        void verbinde("anthropic-api", key.trim());
                                }, children: [_jsx("input", { className: "key-feld", type: "password", autoComplete: "off", spellCheck: false, placeholder: "sk-ant-\u2026", "aria-label": "API-Schl\u00FCssel", value: key, onChange: (e) => setKey(e.target.value) }), _jsx("button", { type: "submit", disabled: !key.trim(), children: "Hinterlegen" })] }))] })] })), _jsx(Fuss, { fehler: fehler, children: _jsx("button", { type: "button", className: "primaer", onClick: () => onFertig(stand !== null && claudeBereit(stand)), children: "Fertig" }) }), stand && !claudeBereit(stand) && _jsx("p", { className: "gedaempft klein", children: "Geht auch sp\u00E4ter, dann erinnert dich oben ein Hinweis." })] }));
}
/** "Verbindung testen" for the first connection of a kind. */
function Testen({ api, stand, art }) {
    const v = stand?.daten.verbindungen.find((v) => v.art === art);
    return v ? _jsx(VerbindungTesten, { api: api, id: v.id }) : null;
}
