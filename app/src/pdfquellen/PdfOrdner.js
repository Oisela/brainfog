import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState, useSyncExternalStore } from "react";
import { pdfOrdnerEntfernen, pdfOrdnerListe } from "../api";
import { Hilfe } from "../design/Hilfe";
import { textAbgleich } from "./abgleich";
function abgleichText(s) {
    if (s.fehler)
        return `Texte lassen sich gerade nicht lesen: ${s.fehler}`;
    if (s.laeuft)
        return s.gesamt ? `Liest Texte für die Suche: ${s.fertig} von ${s.gesamt}` : "Sucht neue PDFs …";
    if (s.fertig < s.gesamt)
        return `Angehalten bei ${s.fertig} von ${s.gesamt}.`;
    return "Die Texte aller PDFs sind gelesen.";
}
/**
 * Settings › Dateien: reading the text of the PDFs for the tutor's `suche`. The vaults above are
 * the PDF folders now (`pdf::alle_ordner`); folders chosen before 0.5 are listed here and still
 * count until removed. Nothing of them goes into the vault.
 */
export function PdfOrdner() {
    const [liste, setListe] = useState(null);
    const [fehler, setFehler] = useState(null);
    const stand = useSyncExternalStore(textAbgleich.abonniere, textAbgleich.stand);
    const laden = () => pdfOrdnerListe().then(setListe, (e) => setFehler(String(e)));
    useEffect(() => void laden(), []);
    async function machen(f) {
        setFehler(null);
        try {
            await f();
            await laden();
            void textAbgleich.starte();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("section", { id: "e-pdf", "aria-labelledby": "h-pdf", children: [_jsx("h2", { id: "h-pdf", children: _jsx(Hilfe, { name: "Texte der PDFs", text: "Die PDFs deiner Vaults bleiben, wo sie sind; die App liest nur ihren Text f\u00FCr die Suche des Tutors. Altpr\u00FCfungen, die du zur\u00FCckh\u00E4ltst, liest sie nicht. Unter Windows l\u00E4dt Drive f\u00FCr Desktop dabei jede Datei herunter, bei einem ganzen Uni-Ordner viele Gigabyte; w\u00E4hle dort die Ordner, die du brauchst, oder stell sie in Drive auf \u201EOffline verf\u00FCgbar\u201C.", children: "Texte der PDFs" }) }), liste && liste.length > 0 && (_jsx("p", { className: "gedaempft klein", children: "Fr\u00FCher gew\u00E4hlte PDF-Ordner, sie z\u00E4hlen weiter mit:" })), liste && liste.length > 0 && (_jsx("ul", { className: "pdf-ordner-liste", children: liste.map((o) => (_jsxs("li", { children: [_jsx("span", { className: "mono pfad", children: o }), " ", _jsx("button", { "aria-label": `${o} entfernen`, onClick: () => void machen(() => pdfOrdnerEntfernen(o)), children: "Entfernen" })] }, o))) })), liste && (_jsxs("p", { className: "gedaempft klein", children: [abgleichText(stand), " ", stand.laeuft ? (_jsx("button", { onClick: () => textAbgleich.stoppe(), children: "Anhalten" })) : (_jsx("button", { onClick: () => void textAbgleich.starte(), children: "Jetzt lesen" }))] })), fehler && _jsx("p", { className: "fehler klein", children: fehler })] }));
}
