import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { feedbackSenden } from "../api";
import { Hilfe } from "../design/Hilfe";
import { featuresListe, feedbackListe } from "../einstellungen/befehle";
import { fehlerText, zeitpunktText } from "../einstellungen/meldungen";
// Display names only; the words in features.json come from `lern_core::features::STATUS`.
const STAND = {
    geplant: { name: "Geplant", klasse: "status-offen" },
    "in-arbeit": { name: "In Arbeit", klasse: "status-laeuft" },
    "zum-testen": { name: "Zum Testen", klasse: "status-hilfe" },
    fertig: { name: "Fertig", klasse: "status-geloest" },
};
function Kommentare({ liste, jetzt }) {
    if (liste.length === 0)
        return null;
    return (_jsx("ul", { className: "meine-feedbacks feature-kommentare", "aria-label": "Kommentare", children: liste.map((k) => (_jsxs("li", { className: "mein-feedback-antwort", "data-testid": "feature-kommentar", children: [_jsx("span", { className: "etikett", children: k.erstellt ? zeitpunktText(k.erstellt, jetzt) : "ohne Datum" }), _jsx("p", { children: k.text ?? k.titel }), k.antwort && _jsx("p", { className: "klein gedaempft", children: `Leitung: ${k.antwort}` })] }, k.id))) }));
}
function KommentarForm({ feature, unterpunkt, wofuer, onGespeichert }) {
    const [text, setText] = useState("");
    const [beschaeftigt, setBeschaeftigt] = useState(false);
    const [fehler, setFehler] = useState(null);
    const feldId = `kommentar-${feature}-${unterpunkt ?? "kachel"}`;
    async function onSubmit(e) {
        e.preventDefault();
        const t = text.trim();
        if (!t)
            return;
        setBeschaeftigt(true);
        setFehler(null);
        try {
            // A comment is a feedback with the feature as reference (docs/format/features.md).
            await feedbackSenden(t, false, {
                ansicht: "bau/features",
                lektion: null,
                schritt: null,
                stufe: null,
                letzte_eingabe: null,
                feature,
                unterpunkt,
            });
            setText("");
            onGespeichert();
        }
        catch (err) {
            setFehler(fehlerText(err));
        }
        finally {
            setBeschaeftigt(false);
        }
    }
    return (_jsxs("details", { className: "neue-idee-kasten", children: [_jsx("summary", { className: "neue-idee-schalter", children: "Kommentar" }), _jsxs("form", { className: "neue-idee-form", onSubmit: (e) => void onSubmit(e), children: [fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), _jsxs("div", { className: "form-zeile", children: [_jsx("label", { htmlFor: feldId, children: `Kommentar zu „${wofuer}“` }), _jsx("textarea", { id: feldId, rows: 2, value: text, placeholder: "Was soll besser werden, was fehlt?", onChange: (e) => setText(e.target.value), disabled: beschaeftigt })] }), _jsx("button", { type: "submit", disabled: beschaeftigt || !text.trim(), children: beschaeftigt ? "Speichere …" : "Kommentar speichern" })] })] }));
}
function Kachel({ f, kommentare, jetzt, onGespeichert }) {
    const stand = STAND[f.status] ?? { name: f.status || "ohne Stand", klasse: "status-offen" };
    const von = (u) => kommentare.filter((k) => (k.unterpunkt ?? null) === u);
    return (_jsxs("li", { className: "karte stapel", "data-feature": f.id, children: [_jsxs("div", { className: "idee-kopf", children: [_jsx("span", { className: "idee-titel", children: f.name }), _jsx("span", { className: `status ${stand.klasse}`, children: stand.name })] }), f.zweck && _jsx("p", { children: f.zweck }), _jsx(Kommentare, { liste: von(null), jetzt: jetzt }), _jsx(KommentarForm, { feature: f.id, unterpunkt: null, wofuer: f.name, onGespeichert: onGespeichert }), f.unterpunkte.length > 0 && (_jsx("ul", { className: "meine-feedbacks", "aria-label": `Was ${f.name} können muss`, children: f.unterpunkte.map((u) => (_jsxs("li", { className: "mein-feedback", "data-unterpunkt": u.id, "data-da": u.da ? "ja" : "nein", children: [_jsxs("div", { className: "mein-feedback-kopf", children: [_jsx("span", { className: "mein-feedback-titel", children: u.name }), _jsx("span", { className: `status ${u.da ? "status-geloest" : "status-offen"}`, children: u.da ? "✓ da" : "fehlt" })] }), _jsx(Kommentare, { liste: von(u.id), jetzt: jetzt }), _jsx(KommentarForm, { feature: f.id, unterpunkt: u.id, wofuer: u.name, onGespeichert: onGespeichert })] }, u.id))) }))] }));
}
/** Bau › Features: the list the main session keeps, with the user's comments from the feedback. */
export function SeiteFeatures() {
    const [stand, setStand] = useState({ art: "laedt" });
    const lade = useCallback(() => {
        let aktiv = true;
        Promise.all([featuresListe(), feedbackListe()]).then(([features, feedbacks]) => aktiv && setStand({ art: "da", features, feedbacks }), (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }));
        return () => {
            aktiv = false;
        };
    }, []);
    useEffect(lade, [lade]);
    const jetzt = new Date();
    return (_jsxs("section", { className: "breit", "aria-labelledby": "h-features", children: [_jsxs("h2", { id: "h-features", className: "mit-aktion", children: [_jsx(Hilfe, { name: "Features", text: "Die gro\u00DFen Features und was sie k\u00F6nnen m\u00FCssen, aus features.json im Vault. Die Hauptsitzung pflegt die Liste; deine Kommentare landen als Feedback bei ihr.", children: "Features" }), _jsx("button", { type: "button", className: "verweis", onClick: () => void lade(), children: "Neu lesen" })] }), stand.art === "laedt" && _jsx("p", { className: "gedaempft", children: "Features werden gelesen \u2026" }), stand.art === "fehler" && _jsx("p", { className: "fehler", children: stand.text }), stand.art === "da" && !stand.features.vorhanden && (_jsxs("p", { className: "gedaempft", children: ["Noch keine Feature-Liste. Die Hauptsitzung legt sie als ", _jsx("code", { children: "features.json" }), " im Vault an, danach stehen die Features hier."] })), stand.art === "da" && stand.features.vorhanden && (
            // One column on purpose: tiles of unequal height side by side would leave holes.
            _jsx("ul", { className: "feature-liste stapel", "aria-label": "Features", children: stand.features.features.map((f) => (_jsx(Kachel, { f: f, kommentare: stand.feedbacks.filter((k) => k.feature === f.id), jetzt: jetzt, onGespeichert: () => void lade() }, f.id))) }))] }));
}
