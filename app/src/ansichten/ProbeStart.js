import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { pdfOrdnerHinzufuegen } from "../api";
import { lies, schreib } from "../einstellungen/speicher";
const ABLAUF_GESEHEN = "probe-ablauf-gesehen";
/** After the first start the explanation stays folded; it is still one click away. */
export function merkeAblaufGesehen() {
    schreib(ABLAUF_GESEHEN, "1");
}
/** How a mock exam goes. Open until the first one is started. */
export function Ablauf() {
    const [offen] = useState(() => lies(ABLAUF_GESEHEN) === null);
    return (_jsxs("details", { className: "probe-ablauf", open: offen, children: [_jsx("summary", { children: "So l\u00E4uft eine Probepr\u00FCfung" }), _jsxs("ol", { children: [_jsx("li", { children: "Du rechnest auf Papier. Die Uhr l\u00E4uft ab \u201EUhr starten\u201C, Pause h\u00E4lt sie an." }), _jsx("li", { children: "Ist die Zeit um, darfst du weiterrechnen. Die Zeit dar\u00FCber wird nur vermerkt." }), _jsx("li", { children: "\u201EAbgeben\u201C beendet das Rechnen." }), _jsx("li", { children: "Dann sch\u00E4tzt du deine Punkte, noch bevor du korrigierst. So siehst du, wie gut du dich einsch\u00E4tzt." }), _jsx("li", { children: "In der Selbstkorrektur vergibst du die Punkte je Teilaufgabe selbst." }), _jsx("li", { children: "Am Ende siehst du die Auswertung und was daraus als N\u00E4chstes dran ist." })] }), _jsx("p", { children: "Mit Esc gehst du jederzeit raus. Die Probepr\u00FCfung bleibt erhalten, die Uhr l\u00E4uft weiter." })] }));
}
/** What may be used. Says so when nobody entered it yet, so the gap gets noticed. */
export function Erlaubt({ text }) {
    return text ? (_jsxs("p", { className: "probe-erlaubt", children: [_jsx("span", { className: "etikett", children: "Erlaubt" }), text] })) : (_jsx("p", { className: "gedaempft klein", children: "Was erlaubt ist, tr\u00E4gst du im Fach unter Bearbeiten ein." }));
}
/**
 * Where the PDF of the exam stands. Without it the task text carries on, so this says why and
 * offers the one thing that can be done from here: naming the folder it lies in.
 */
export function PdfHinweis({ pdf, fehler, vorStart = false, onOrdner, }) {
    const [meldung, setMeldung] = useState(null);
    async function waehle() {
        try {
            const pfad = await open({ directory: true, title: "Ordner mit den PDFs wählen" });
            if (typeof pfad !== "string")
                return;
            await pdfOrdnerHinzufuegen(pfad);
            setMeldung(null);
            onOrdner();
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    if (fehler) {
        return (_jsxs("p", { className: "gedaempft klein probe-pdf-hinweis", children: [pdf.datei, " lie\u00DF sich nicht \u00F6ffnen, du siehst den Aufgabentext. (", fehler, ")"] }));
    }
    if (pdf.vorhanden) {
        return vorStart ? (_jsxs("p", { className: "gedaempft klein probe-pdf-hinweis", children: ["Das PDF liegt auf diesem Ger\u00E4t", pdf.seite ? `, es öffnet auf Seite ${pdf.seite}` : "", ". Beim Rechnen w\u00E4hlst du zwischen Text und PDF."] })) : null;
    }
    if (pdf.hinweis) {
        return (_jsxs("p", { className: "gedaempft klein probe-pdf-hinweis", children: ["Du siehst den Aufgabentext. ", pdf.hinweis] }));
    }
    return (_jsxs("div", { className: "gedaempft klein probe-pdf-hinweis", children: [_jsxs("p", { children: [pdf.datei, " liegt nicht auf diesem Ger\u00E4t, du siehst den Aufgabentext. Leg die Datei in den Ordner", " ", _jsx("span", { className: "mono", children: "quellen/dateien/" }), " im Vault oder w\u00E4hle den Ordner, in dem sie liegt", pdf.ordner ? ` (bisher ${pdf.ordner})` : "", "."] }), _jsx("button", { onClick: () => void waehle(), children: "Ordner w\u00E4hlen" }), meldung && _jsx("p", { className: "fehler", children: meldung })] }));
}
