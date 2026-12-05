import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { Denkfeld } from "../lernen/Denkfeld";
import { Markdown } from "../markdown/Markdown";
import { useVault } from "../vault";
import { tauriEingangApi } from "./api";
import "../lernen/lernen.css";
import "./eingang.css";
const ARTEN = {
    aussage: "Aussage",
    formel: "Formel",
    begriff: "Begriff",
    methode: "Methode",
    aufgabe: "Aufgabe",
    groessenordnung: "Größenordnung",
    skizze: "Skizze",
};
function Zusatz({ titel, eintraege }) {
    if (eintraege.length === 0)
        return null;
    return (_jsxs("div", { className: "eingang-zusatz", children: [_jsx("span", { className: "etikett", children: titel }), _jsx(Markdown, { text: eintraege.map((e) => `- ${e}`).join("\n") })] }));
}
/** One proposal, open: everything it says, and the two fields that become the learner's own. */
function Vorschlag({ k, beschaeftigt, onBestaetigen, onAblehnen, }) {
    const [aussage, setAussage] = useState(k.aussage);
    const [text, setText] = useState(k.text);
    const offen = k.offen.length > 0;
    const kopf = [k.art ? ARTEN[k.art] ?? k.art : null, ...k.themen.map((t) => t.titel), k.quelle && `von ${k.quelle}`];
    return (_jsxs("div", { className: "eingang-vorschlag", "data-testid": "vorschlag", children: [_jsx("p", { className: "etikett", children: kopf.filter(Boolean).join(" · ") }), k.hinweis && (_jsx("div", { className: "gedaempft klein eingang-hinweis", children: _jsx(Markdown, { text: k.hinweis }) })), _jsx(Denkfeld, { titel: "Kernaussage, in deinen Worten", wert: aussage, onWert: setAussage, onAbschicken: () => !offen && onBestaetigen(aussage, text, false), deaktiviert: beschaeftigt }), _jsx(Denkfeld, { titel: "Formel und Text, darf leer sein", wert: text, onWert: setText, onAbschicken: () => !offen && onBestaetigen(aussage, text, false), deaktiviert: beschaeftigt }), k.gueltig_wenn && (_jsxs("div", { className: "eingang-zusatz", children: [_jsx("span", { className: "etikett", children: "Gilt, wenn" }), _jsx(Markdown, { text: k.gueltig_wenn })] })), _jsx(Zusatz, { titel: "Auch genannt", eintraege: k.aliase }), _jsx(Zusatz, { titel: "Grenzf\u00E4lle", eintraege: k.grenzfaelle }), _jsx(Zusatz, { titel: "Fallen", eintraege: k.fallen }), offen && (_jsxs("p", { className: "klein", "data-testid": "offene-verweise", children: ["Baut auf etwas, das noch kein Knoten ist: ", k.offen.map((o) => o.titel).join(", "), ". Best\u00E4tige das zuerst, oder \u00FCbernimm diesen Vorschlag ohne diese Verweise."] })), _jsxs("div", { className: "wiederholen-knoepfe", children: [!offen && (_jsxs("button", { className: "primaer", disabled: beschaeftigt || !aussage.trim(), onClick: () => onBestaetigen(aussage, text, false), children: ["Best\u00E4tigen ", _jsx("kbd", { children: "Strg+Enter" })] })), offen && (_jsx("button", { disabled: beschaeftigt || !aussage.trim(), onClick: () => onBestaetigen(aussage, text, true), children: "Ohne diese Verweise best\u00E4tigen" })), _jsx("button", { disabled: beschaeftigt, onClick: onAblehnen, children: "Ablehnen" })] })] }));
}
/**
 * „Eingang“: what an AI proposed waits here for a decision. Nothing reaches the vault without it,
 * and the core statement is the learner's: he rewrites it before confirming. All rules are in
 * `lern_core::eingang::knoten`.
 */
export function Eingang({ api = tauriEingangApi }) {
    const { vault } = useVault();
    const [stand, setStand] = useState(null);
    const [offenId, setOffenId] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [schritt, setSchritt] = useState(null);
    const [beschaeftigt, setBeschaeftigt] = useState(false);
    const laden = useCallback(async () => {
        const s = await api.stand();
        setStand(s);
        // The next one stays open, so a pile of proposals goes one after the other.
        setOffenId((id) => (s.vorschlaege.some((k) => k.id === id) ? id : s.vorschlaege[0]?.id ?? null));
    }, [api]);
    useEffect(() => {
        laden().catch((e) => setFehler(String(e)));
    }, [laden, vault.root]);
    async function tu(schrittTun) {
        if (beschaeftigt)
            return;
        setBeschaeftigt(true);
        try {
            const s = await schrittTun();
            setSchritt(s);
            setFehler(null);
            await laden();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setBeschaeftigt(false);
        }
    }
    function bestaetige(k, aussage, text, ohneOffene) {
        void tu(async () => {
            const u = await api.bestaetigen(k.id, k.stand, aussage, text, ohneOffene);
            return { satz: `„${u.titel}“ ist jetzt ein Knoten.`, zurueck: () => api.zuruecknehmen(u.id, u.stand) };
        });
    }
    function lehneAb(k) {
        void tu(async () => {
            await api.ablehnen(k.id, k.stand);
            return { satz: `„${k.titel}“ ist abgelehnt.`, zurueck: () => api.zurueckholen(k.id) };
        });
    }
    if (!stand) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Eingang" }), fehler ? _jsx("p", { className: "fehler", children: fehler }) : _jsx("p", { className: "gedaempft", children: "Der Eingang wird gelesen \u2026" })] }));
    }
    return (_jsxs("section", { className: "ansicht eingang", children: [_jsx("h1", { children: "Eingang" }), schritt && (_jsxs("p", { className: "eingang-schritt klein", role: "status", "data-testid": "eingang-schritt", children: [_jsx("span", { children: schritt.satz }), _jsx("button", { className: "verweis", onClick: () => void tu(async () => (await schritt.zurueck(), null)), children: "R\u00FCckg\u00E4ngig" })] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler })), stand.vorschlaege.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Noch nichts im Eingang." })) : (_jsx("ul", { className: "eingang-liste", "aria-label": "Knoten-Vorschl\u00E4ge", children: stand.vorschlaege.map((k) => {
                    const auf = k.id === offenId;
                    return (_jsxs("li", { children: [_jsxs("button", { className: "eingang-zeile", "aria-expanded": auf, onClick: () => setOffenId(auf ? null : k.id), children: [_jsx("span", { className: "eingang-titel", children: _jsx(Markdown, { text: k.titel }) }), !auf && (_jsx("span", { className: "klein gedaempft", children: _jsx(Markdown, { text: k.aussage }) }))] }), auf && (_jsx(Vorschlag, { k: k, beschaeftigt: beschaeftigt, onBestaetigen: (a, t, o) => bestaetige(k, a, t, o), onAblehnen: () => lehneAb(k) }, k.stand))] }, k.id));
                }) })), stand.weitere > 0 && (_jsxs("p", { className: "gedaempft klein", "data-testid": "eingang-weitere", children: ["Dazu liegen hier ", stand.weitere === 1 ? "ein weiterer Entwurf" : `${stand.weitere} weitere Entwürfe`, ": Lektionen, Pr\u00FCfungen oder Applets. Die \u00FCbernimmt die App noch nicht."] })), stand.kaputt.length > 0 && (_jsxs("div", { className: "eingang-zusatz", children: [_jsx("span", { className: "etikett", children: "Nicht lesbar" }), _jsx("ul", { className: "klein gedaempft", children: stand.kaputt.map((k) => (_jsx("li", { className: "mono", children: k }, k))) })] })), stand.abgelehnt.length > 0 && (_jsxs("details", { className: "eingang-abgelehnt", children: [_jsxs("summary", { className: "etikett", children: ["Abgelehnt (", stand.abgelehnt.length, ")"] }), _jsx("ul", { className: "eingang-liste", children: stand.abgelehnt.map((k) => (_jsxs("li", { className: "eingang-abgelehnt-zeile", children: [_jsx("span", { children: _jsx(Markdown, { text: k.titel }) }), _jsx("button", { className: "verweis klein", disabled: beschaeftigt, onClick: () => void tu(async () => (await api.zurueckholen(k.id), null)), children: "Zur\u00FCckholen" })] }, k.id))) })] }))] }));
}
