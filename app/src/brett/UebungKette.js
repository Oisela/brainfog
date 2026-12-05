import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Text } from "./karten";
import { Markdown } from "../markdown/Markdown";
import { KettenZeichen } from "./KettenZeichen";
import { aenderungLabel, aktuellerSchritt, ketteStore, schrittId, useKette } from "./uebung-kette";
import { freiSteuerung } from "../tutor/frei/steuerung";
import "./uebung-kette.css";
const SCHRITT_FARBE = {
    formel: ["--farbe-formel", "--farbe-formel-soft"],
    ansatz: ["--farbe-aufgabe", "--farbe-aufgabe-soft"],
    variante: ["--farbe-skript", "--farbe-skript-soft"],
};
/**
 * The card-chain round on the whiteboard (0.8.5, A2; entwurf/v0.8/ablaeufe "Karten-Kette",
 * test points 4, 6, 7): three signs top right; the tutor asks each step and judges it, judged
 * formulas and the start stay on the left while the variant comes on the right; thumbs down
 * deletes a bad card.
 */
export function UebungKette() {
    const lauf = useKette();
    if (!lauf)
        return null;
    const { kette, beurteilt, hinweis, fehler, arbeitet } = lauf;
    const schritt = aktuellerSchritt(lauf);
    const erledigt = (s) => schrittId(s) in beurteilt;
    const links = kette.schritte.filter((s) => s.art !== "variante" && erledigt(s));
    // The old task stands left below the formula, as in the design: he needs its text to say how he starts.
    const aufgabe = schritt?.art === "ansatz" ? schritt.aufgabe : null;
    const schlecht = (id) => (_jsx("button", { type: "button", className: "kette-schlecht", disabled: arbeitet, title: "Diese Karte ist schlecht und soll nicht wiederkommen", onClick: () => void ketteStore.daumenRunter(id), children: "Karte ist schlecht" }));
    const verdeckt = (_jsxs("article", { className: "kette-kachel", children: [_jsx("span", { className: "kette-etikett", children: "L\u00F6sung" }), _jsx("div", { className: "kette-verdeckt", children: "Verdeckt, bis du deinen Ansatz gesagt hast" })] }));
    const inhalt = (_jsxs("section", { className: "kette-ansicht", "aria-label": `Karten-Kette: ${kette.titel}`, "data-testid": "uebung-kette", children: [_jsxs("header", { className: "kette-kopf", children: [_jsxs("span", { className: "plan-ort", children: [_jsx("span", { className: "plan-titel", children: "Runde" }), _jsx("span", { className: "plan-cortex", children: kette.titel })] }), _jsx("div", { className: "plan-schritte", "aria-label": "Schritte", children: kette.schritte.map((s, i) => {
                            const [c, soft] = SCHRITT_FARBE[s.art];
                            const stand = s === schritt ? "aktuell" : erledigt(s) || lauf.uebersprungen.includes(schrittId(s)) ? "besucht" : "kommend";
                            return (_jsx("span", { className: `plan-schritt ${stand}`, style: { "--c": `var(${c})`, "--s": `var(${soft})` }, children: stand === "besucht" ? "✓" : i + 1 }, i));
                        }) }), _jsxs("div", { className: "kette-kopf-rechts", children: [_jsx(KettenZeichen, { stand: kette.stand }), _jsx("button", { type: "button", className: "kette-schliessen", onClick: () => ketteStore.schliesse(), children: "Beenden" })] })] }), _jsxs("div", { className: "kette-rumpf", children: [hinweis && (_jsx("p", { className: "kette-hinweis", role: "status", children: hinweis })), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), _jsxs("div", { className: "kette-spalten", children: [(links.length > 0 || aufgabe) && (_jsxs("aside", { className: "kette-links", "aria-label": "Bleibt stehen", "data-testid": "kette-links", children: [links.map((s) => s.art === "formel" ? (_jsxs("article", { className: "kette-kachel kette-formel", children: [_jsx("span", { className: "kette-etikett", children: "\u03A3 \u00B7 Formel \u2713" }), _jsx("div", { className: "kette-text", children: _jsx(Text, { text: s.karte.antwort }) }), s.karte.quelle && _jsx("span", { className: "kette-quelle", children: s.karte.quelle })] }, s.karte.id)) : s.art === "ansatz" ? (_jsxs("article", { className: "kette-kachel kette-ansatz", children: [_jsx("span", { className: "kette-etikett", children: "\u27A4 \u00B7 Ansatz \u2713" }), _jsx("p", { className: "kette-aufgabe-titel", children: s.aufgabe.titel }), beurteilt[s.aufgabe.aufgabe] && _jsx("p", { className: "kette-text", children: beurteilt[s.aufgabe.aufgabe] })] }, s.aufgabe.aufgabe)) : null), aufgabe && (_jsxs("article", { className: "kette-kachel kette-ansatz", "data-testid": "kette-aufgabe", children: [_jsx("span", { className: "kette-etikett", children: "\u27A4 \u00B7 Alte Aufgabe" }), _jsx("p", { className: "kette-aufgabe-titel", children: aufgabe.titel }), aufgabe.text ? (
                                            // Markdown as in the mock exam: the task has paragraphs and bold part letters.
                                            _jsx("div", { className: "kette-text", children: _jsx(Markdown, { text: aufgabe.text }) })) : (_jsx("p", { className: "kette-quelle", children: "Der Text steht auf dem Blatt." }))] }))] })), _jsxs("div", { className: "kette-rechts", children: [schritt?.art === "formel" && (_jsxs("article", { className: "kette-kachel kette-formel", children: [_jsx("span", { className: "kette-etikett", children: "\u03A3 \u00B7 Formel-Karte" }), _jsxs("div", { className: "kette-frage", children: [_jsx(Text, { text: schritt.karte.frage }), schritt.karte.luecke && _jsx(Text, { text: schritt.karte.luecke })] }), _jsx("div", { className: "kette-verdeckt", children: "verdeckt" })] })), aufgabe && verdeckt, schritt?.art === "variante" && (_jsxs(_Fragment, { children: [_jsxs("article", { className: "kette-kachel kette-variante", children: [_jsxs("div", { className: "kette-variante-kopf", children: [_jsxs("span", { className: "kette-etikett", children: ["\u27F3 \u00B7 Variante: ", aenderungLabel(schritt.variante.aenderung)] }), schritt.leichter && _jsx("span", { className: "kette-welle-chip", children: "erst etwas Leichteres" })] }), _jsx("div", { className: "kette-frage", children: _jsx(Text, { text: schritt.variante.frage }) }), _jsx("div", { className: "kette-aktionen", children: schlecht(schritt.variante.id) })] }), verdeckt] })), !schritt && (_jsxs("article", { className: "kette-kachel kette-fertig", children: [_jsx("span", { className: "kette-etikett", children: "Runde geschafft" }), _jsx("p", { children: "Alle f\u00E4lligen Schritte dieser Runde sind erledigt." }), _jsx("div", { className: "kette-aktionen", children: _jsx("button", { type: "button", className: "primaer", onClick: () => ketteStore.schliesse(), children: "Fertig" }) })] }))] })] })] })] }));
    // Inside the Tutor page, portal into `.tutor-whiteboard`: placed by the board's own measures
    // (`--wb-kopf-h`, `--leiste-unten`) instead of inside `.wb-kopf`'s small box (uebung-kette.css).
    const ziel = typeof document !== "undefined" ? document.querySelector(".tutor-whiteboard") : null;
    return ziel ? createPortal(inhalt, ziel) : inhalt;
}
/**
 * The tutor window's buttons during a round, as in the design: „🎙 Sagen“ (a start: „🎙 Ansatz sagen“)
 * puts him in the one field of the tutor window, „Weiß nicht“, a quiet „Überspringen ›“.
 */
export function UebungKetteKnoepfe({ ansicht }) {
    const lauf = useKette();
    const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
    const schritt = aktuellerSchritt(lauf);
    if (ansicht !== "tutor" || !lauf || !schritt)
        return null;
    const aus = laeuft || lauf.arbeitet;
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", disabled: aus, onClick: (e) => e.currentTarget.closest(".hans-leiste")?.querySelector('[data-testid="frei-feld"]')?.focus(), children: schritt.art === "formel" ? "🎙 Sagen" : "🎙 Ansatz sagen" }), _jsx("button", { type: "button", disabled: aus, onClick: () => void ketteStore.weissNicht(), children: "Wei\u00DF nicht" }), _jsx("button", { type: "button", className: "hans-knopf-leise", disabled: aus, onClick: () => void ketteStore.ueberspringen(), children: "\u00DCberspringen \u203A" })] }));
}
