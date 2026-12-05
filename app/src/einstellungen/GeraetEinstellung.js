import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { geraetSetzen } from "../api";
import { Hilfe } from "../design/Hilfe";
import { useVault } from "../vault";
const standardApi = {
    geraetSetzen,
};
export function GeraetEinstellung({ api = standardApi }) {
    const { vault, setVault } = useVault();
    const [eingabe, setEingabe] = useState(vault.device ?? "");
    const [meldung, setMeldung] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    useEffect(() => {
        setEingabe(vault.device ?? "");
    }, [vault.device]);
    const getrimmt = eingabe.trim();
    const aktuell = vault.device ?? "";
    const geaendert = getrimmt !== "" && getrimmt !== aktuell;
    const warnung = geaendert && vault.devices.includes(getrimmt)
        ? "Name kommt schon in Logs vor; nur übernehmen, wenn das dieses Gerät war"
        : null;
    async function speichere(e) {
        e.preventDefault();
        if (!geaendert || laeuft)
            return;
        setLaeuft(true);
        setMeldung(null);
        try {
            const neu = await api.geraetSetzen(getrimmt);
            setVault?.(neu);
            setMeldung({ text: "Gerätename gespeichert.", art: "erfolg" });
        }
        catch (err) {
            setMeldung({
                text: typeof err === "string" ? err : "Fehler beim Speichern des Gerätenamens.",
                art: "fehler",
            });
        }
        finally {
            setLaeuft(false);
        }
    }
    const fehler = meldung?.art === "fehler";
    return (_jsxs(_Fragment, { children: [_jsxs("form", { className: "einstellung", onSubmit: (e) => void speichere(e), children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Ger\u00E4t", text: "Name dieses Rechners in den Logs. Wird in Dateinamen verwendet (z. B. sitzungen/pc-2026-11.jsonl).", children: _jsx("label", { className: "einstellung-name", htmlFor: "geraetename-feld", children: "Ger\u00E4t" }) }) }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx("input", { id: "geraetename-feld", type: "text", className: "geraet-feld", value: eingabe, placeholder: "z. B. pc, laptop", autoComplete: "off", spellCheck: false, disabled: laeuft, "aria-invalid": fehler, "aria-describedby": "geraetename-meldung", onChange: (e) => {
                                    setEingabe(e.target.value);
                                    setMeldung(null);
                                } }), _jsx("button", { type: "submit", disabled: !geaendert || laeuft, children: "Speichern" })] })] }), meldung && (_jsx("p", { id: "geraetename-meldung", className: `geraet-meldung ${meldung.art === "fehler" ? "fehler klein" : "gedaempft klein"}`, role: meldung.art === "fehler" ? "alert" : "status", children: meldung.text })), !meldung && warnung && (_jsx("p", { id: "geraetename-meldung", className: "geraet-meldung warnung klein", role: "status", children: warnung }))] }));
}
