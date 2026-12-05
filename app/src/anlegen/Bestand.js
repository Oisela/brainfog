import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { tauriAnlegenApi } from "./api";
import "./anlegen.css";
function Liste({ titel, zeilen }) {
    return (_jsxs("div", { className: "bestand-spalte", children: [_jsx("span", { className: "etikett", children: titel }), zeilen.length > 0 ? (_jsx("ul", { className: "liste-schlicht", children: zeilen.map((z) => (_jsx("li", { children: z }, z))) })) : (_jsx("p", { className: "gedaempft klein", children: "Nichts." }))] }));
}
/** What a subject has and lacks, and the task that lets a model build the rest over the MCP. */
export function Bestand({ fachId, pruefung, api = tauriAnlegenApi, }) {
    const [b, setB] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [kopiert, setKopiert] = useState(null);
    useEffect(() => {
        let aktuell = true;
        api.bestand(fachId, pruefung).then((d) => aktuell && setB(d), (e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, [api, fachId, pruefung]);
    async function kopiere() {
        if (!b)
            return;
        try {
            await navigator.clipboard.writeText(b.auftrag);
            setKopiert("ja");
        }
        catch {
            // The text stays selectable; the webview may refuse the clipboard.
            setKopiert("nein");
        }
    }
    if (fehler)
        return _jsx("p", { className: "fehler klein", children: fehler });
    if (!b)
        return _jsx("p", { className: "gedaempft klein", children: "Der Bestand wird gelesen \u2026" });
    return (_jsxs("div", { className: "bestand", "data-testid": "bestand", children: [_jsxs("div", { className: "bestand-spalten", children: [_jsx(Liste, { titel: "Da", zeilen: b.da }), _jsx(Liste, { titel: "Fehlt noch", zeilen: b.fehlt })] }), _jsxs("section", { className: "bestand-auftrag", "aria-label": "Auftrag f\u00FCr eine KI", children: [_jsx("h3", { children: "Inhalte \u00FCber eine KI bauen" }), _jsx("p", { className: "klein gedaempft", children: "Die App baut aus den Dateien keine Inhalte, das macht eine KI \u00FCber die MCP-Br\u00FCcke. Trag den Server unter Einstellungen \u203A MCP ein und gib dort das Schreiben frei. Dann kopier den Auftrag in die KI und h\u00E4ng die PDFs an." }), _jsx("button", { type: "button", onClick: () => void kopiere(), children: kopiert === "ja" ? "Kopiert" : "Auftrag kopieren" }), kopiert === "nein" && _jsx("p", { className: "klein gedaempft", children: "Kopieren ging nicht, bitte den Text markieren." }), _jsx("pre", { className: "mono bestand-text", children: b.auftrag })] })] }));
}
