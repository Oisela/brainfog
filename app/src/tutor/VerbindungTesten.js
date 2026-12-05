import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
/** "Verbindung testen" for one connection, with what came back beside it. */
export function VerbindungTesten({ api, id }) {
    const [laeuft, setLaeuft] = useState(false);
    const [ergebnis, setErgebnis] = useState(null);
    async function teste() {
        setLaeuft(true);
        setErgebnis(null);
        try {
            setErgebnis({ text: `Geht: ${await api.testen(id)}`, gut: true });
        }
        catch (e) {
            setErgebnis({ text: `Geht nicht: ${String(e)}`, gut: false });
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs("span", { className: "zeile-knoepfe", children: [_jsx("button", { type: "button", disabled: laeuft, onClick: () => void teste(), children: "Verbindung testen" }), laeuft && _jsx("span", { className: "gedaempft klein", children: "Wird getestet \u2026" }), ergebnis && (_jsx("span", { className: ergebnis.gut ? "status status-geloest" : "fehler klein", role: "status", children: ergebnis.text }))] }));
}
