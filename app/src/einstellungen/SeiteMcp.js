import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { detectPlatform } from "../update/release";
import { useVault } from "../vault";
import { mcpSchreibenSetzen, mcpStatus } from "./befehle";
import { aktionText, eintraege, plattformName } from "./mcp";
import { fehlerText, zeitpunktText } from "./meldungen";
/** A copy button with feedback, failure message and timer cleanup. */
function KopierKnopf({ text, beschriftung = "Kopieren", ariaLabel, }) {
    const [status, setStatus] = useState("idle");
    useEffect(() => {
        if (status === "idle")
            return;
        const t = setTimeout(() => setStatus("idle"), 2000);
        return () => clearTimeout(t);
    }, [status]);
    async function kopiere() {
        try {
            await navigator.clipboard.writeText(text);
            setStatus("kopiert");
        }
        catch {
            setStatus("fehler");
        }
    }
    return (_jsxs("span", { className: "kopier-spross", children: [_jsx("button", { type: "button", "aria-label": ariaLabel ?? beschriftung, onClick: kopiere, children: status === "kopiert" ? "Kopiert" : beschriftung }), _jsx("span", { "aria-live": "polite", className: "kopier-status", children: status === "kopiert" ? "In Zwischenablage kopiert" : "" }), status === "fehler" && _jsx("span", { className: "klein fehler", children: "Kopieren ging nicht, bitte markieren." })] }));
}
/** One client card with its copy button and collapsible step-by-step accordion. */
function EintragKarte({ k, os }) {
    return (_jsxs("div", { className: "mcp-eintrag", "data-testid": `mcp-${k.id}`, children: [_jsxs("div", { className: "mcp-eintrag-kopf", children: [_jsx(Hilfe, { name: k.titel, text: k.hilfe, children: _jsx("span", { className: "einstellung-name", children: k.titel }) }), _jsx(KopierKnopf, { text: k.text, ariaLabel: `${k.titel} kopieren` })] }), _jsx("pre", { className: "mono mcp-text", children: k.text }), _jsxs("details", { className: "mcp-anleitung-klappe", "data-testid": `anleitung-${k.id}`, children: [_jsx("summary", { className: "klein mcp-anleitung-titel", children: `Schritt-für-Schritt-Anleitung (${plattformName(os)})` }), _jsx("div", { className: "mcp-anleitung-inhalt", children: _jsx("ol", { className: "klein mcp-schritte", children: k.schritte.map((schritt, idx) => (_jsxs("li", { children: [_jsx("span", { children: schritt.text }), schritt.code && (_jsxs("div", { className: "mcp-schritt-code", children: [_jsx("span", { className: "mono pfad", children: schritt.code }), _jsx(KopierKnopf, { text: schritt.code, beschriftung: "Kopieren", ariaLabel: schritt.kopierenLabel ?? "Kopieren" })] })), schritt.tipp && _jsx("span", { className: "klein gedaempft mcp-schritt-tipp", children: schritt.tipp })] }, idx))) }) })] })] }));
}
/** The page from data: status, the switch, the texts to paste, what was written lately. */
export function McpAnzeige({ s, vault, jetzt, laeuft, onSchreiben, os = detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : ""), }) {
    const karten = eintraege(s.programm, vault, os);
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-mcp-status", "aria-labelledby": "h-mcp-status", children: [_jsx("h2", { id: "h-mcp-status", children: "Status" }), _jsx("p", { "data-testid": "mcp-stand", children: s.schreiben
                            ? "KIs dürfen in deinen Vault schreiben, immer geprüft und mit Spur."
                            : "KIs können deinen Vault lesen, aber nichts ändern." }), _jsx("div", { className: "einstellung", children: _jsx("div", { className: "einstellung-text", children: _jsx("span", { className: "einstellung-name", children: "Vault" }) }) }), _jsx("p", { className: "mono pfad", "data-testid": "mcp-vault", children: vault }), _jsx("div", { className: "einstellung", children: _jsxs("div", { className: "einstellung-text", children: [s.mitgeliefert ? (_jsx(Hilfe, { name: "Programm lern-mcp", text: "Kommt mit der App und wird mit ihr aktualisiert.", children: _jsx("span", { className: "einstellung-name", children: "Programm lern-mcp" }) })) : (_jsx("span", { className: "einstellung-name", children: "Programm lern-mcp" })), !s.programm && (_jsx("span", { className: "klein gedaempft", children: "Nicht gefunden. Es kommt mit dem Installer, ohne ihn: cargo install --path crates/lern-mcp" }))] }) }), _jsx("p", { className: "mono pfad", "data-testid": "mcp-programm", children: s.programm ?? "nicht gefunden" })] }), _jsxs("section", { id: "e-mcp-schreiben", "aria-labelledby": "h-mcp-schreiben", children: [_jsx("h2", { id: "h-mcp-schreiben", children: "Schreiben" }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "KIs d\u00FCrfen schreiben", text: "Aus: Die Br\u00FCcke liest nur. An: Inhalte kommen gepr\u00FCft in den Vault, Fortschritt, Wiederholungen und Logs bleiben unerreichbar. Gilt sofort und nur auf diesem Ger\u00E4t.", children: _jsx("span", { className: "einstellung-name", children: "KIs d\u00FCrfen schreiben" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: s.schreiben, disabled: laeuft, onWechsel: onSchreiben, children: "Schreiben" }) })] })] }), _jsxs("section", { id: "e-mcp-eintragen", "aria-labelledby": "h-mcp-eintragen", children: [_jsx("h2", { id: "h-mcp-eintragen", children: _jsx(Hilfe, { name: "Eintragen", text: "So kommt die Br\u00FCcke in Claude oder einen anderen Client.", children: "Eintragen" }) }), karten.map((k) => (_jsx(EintragKarte, { k: k, os: os }, k.id)))] }), _jsxs("section", { id: "e-mcp-spur", "aria-labelledby": "h-mcp-spur", children: [_jsx("h2", { id: "h-mcp-spur", children: "Zuletzt geschrieben" }), s.letzte.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Noch nichts. Jede Schreibaktion erscheint hier." })) : (_jsx("ul", { className: "mcp-spur", "aria-label": "Letzte Schreibaktionen", children: s.letzte.map((e, i) => (_jsxs("li", { children: [_jsx("span", { className: "mono", children: e.pfad }), _jsx("span", { className: "klein gedaempft", children: `${aktionText(e.aktion)}, ${zeitpunktText(e.t, jetzt)}${e.client ? `, ${e.client}` : ""}` })] }, `${e.t}-${i}`))) }))] })] }));
}
export function SeiteMcp() {
    const { vault } = useVault();
    const [s, setS] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    useEffect(() => {
        let aktiv = true;
        mcpStatus().then((stand) => aktiv && setS(stand), (e) => aktiv && setFehler(fehlerText(e)));
        return () => {
            aktiv = false;
        };
    }, []);
    async function schalte(an) {
        setLaeuft(true);
        setFehler(null);
        try {
            setS(await mcpSchreibenSetzen(an));
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs(_Fragment, { children: [fehler && _jsx("p", { className: "fehler klein", children: fehler }), s ? (_jsx(McpAnzeige, { s: s, vault: vault.root, jetzt: new Date(), laeuft: laeuft, onSchreiben: schalte })) : (!fehler && _jsx("p", { className: "gedaempft klein", children: "Stand wird gelesen \u2026" }))] }));
}
