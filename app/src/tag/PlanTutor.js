import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { Haken } from "../design/Tinte";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { fachVon, wochenText } from "./teile";
// "Mit dem Tutor planen" (0.8.20, S3; docs/entwurf/v0.8.20/semesterplan/index.html, "Tutor"):
// how full the week is before, without change and with the proposal, what changes, what the tutor
// weighed; the talk beside it; the bar with input, dictation, "Lassen" and "Übernehmen" stays at
// the bottom. Nothing changes without his click.
export const zahl = (n) => n.toLocaleString("de-AT", { maximumFractionDigits: 1 });
/** "½ Tag", "1 Tag", "1½ Tage" on half days. */
export function tage(n) {
    const halbe = Math.round(n * 2);
    const z = `${Math.floor(halbe / 2) || (halbe % 2 ? "" : "0")}${halbe % 2 ? "½" : ""}`;
    return `${z} ${halbe <= 2 && halbe > 0 ? "Tag" : "Tage"}`;
}
/** How full a week is, in words and without alarm: "1 Tag zu viel · 3,5 von 2,5". */
export function lageText(a) {
    const von = `${zahl(a.verplant)} von ${zahl(a.verfuegbar)}`;
    if (a.lage === "frei")
        return "frei";
    if (a.lage === "ueberbucht")
        return `${tage(a.zu_viel)} zu viel · ${von}`;
    if (a.lage === "puffer")
        return `${tage(a.puffer)} Puffer · ${von}`;
    return `voll · ${von}`;
}
const ART = { ganz: "ganz", halb: "halb", frei: "frei", reise: "Reisetag" };
const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function tagText(iso) {
    const [j, m, t] = iso.split("-").map(Number);
    const d = new Date(j, m - 1, t);
    return `${KURZ[d.getDay()]} ${t}. ${m}.`;
}
/** One bar: each subject's share, the mark at the available learning days. */
function Last({ titel, a, faecher }) {
    const breite = Math.max(a.verplant, a.verfuegbar, 0.5);
    return (_jsxs("div", { className: "plan-last", children: [_jsx("span", { className: "klein gedaempft", children: titel }), _jsxs("div", { className: "plan-last-balken", role: "img", "aria-label": `${titel}: ${lageText(a)}`, children: [a.faecher
                        .filter((f) => f.lerntage > 0)
                        .map((f) => {
                        const fach = fachVon(faecher, f.fach);
                        return (_jsxs("i", { style: { width: `${(100 * f.lerntage) / breite}%`, background: fach?.farbe }, children: [fach?.name, " ", zahl(f.lerntage)] }, f.fach));
                    }), _jsx("u", { style: { left: `${(100 * a.verfuegbar) / breite}%` } })] }), _jsx("span", { className: "klein", children: lageText(a) })] }));
}
function Aenderung({ a, titel, faecher }) {
    const p = a.art === "geaendert" ? a.nachher : a.posten;
    const name = titel[p.id] ?? p.text ?? "Posten";
    const fach = fachVon(faecher, a.art === "verschoben" ? a.nach_fach : a.fach);
    const marke = fach && _jsxs("b", { style: { color: fach.farbe }, children: [fach.name, " "] });
    if (a.art === "verschoben") {
        return (_jsxs("li", { children: [_jsx("span", { className: "plan-z", children: "\u2192" }), _jsxs("span", { children: [marke, name] }), _jsxs("span", { className: "klein gedaempft", children: ["Woche ", wochenText(a.von_woche), " \u2192 Woche ", wochenText(a.nach_woche)] })] }));
    }
    const zeichen = { hinzugefuegt: "+", entfernt: "–", geaendert: "~" }[a.art];
    const wort = { hinzugefuegt: "neu", entfernt: "fällt weg", geaendert: "geändert" }[a.art];
    return (_jsxs("li", { children: [_jsx("span", { className: "plan-z", children: zeichen }), _jsxs("span", { children: [marke, name] }), _jsxs("span", { className: "klein gedaempft", children: [wort, " \u00B7 Woche ", wochenText(a.woche)] })] }));
}
export function PlanTutor({ seite, faecher, api, frei, onNeu, onZurueck, }) {
    const [eingabe, setEingabe] = useState("");
    const [gespraech, setGespraech] = useState([]);
    const [denkt, setDenkt] = useState(false);
    const [fehler, setFehler] = useState(null);
    const feldRef = useRef(null);
    // The newest proposal; older ones stay in the log until taken or left.
    const v = seite.vorschlaege.at(-1) ?? null;
    async function senden(e) {
        e?.preventDefault();
        const text = eingabe.trim();
        if (!text || denkt)
            return;
        setEingabe("");
        setFehler(null);
        setDenkt(true);
        setGespraech((g) => [...g, { von: "ich", text }, { von: "er", text: "" }]);
        const zeige = (t) => setGespraech((g) => [...g.slice(0, -1), { von: "er", text: t }]);
        let bisher = "";
        try {
            const r = await frei.frage(text, { ansicht: "plan", fach: null, blatt: null }, (stueck) => zeige((bisher += stueck)));
            zeige(r.text);
            await onNeu();
        }
        catch (err) {
            setFehler(String(err));
            setGespraech((g) => g.slice(0, -1));
        }
        finally {
            setDenkt(false);
        }
    }
    async function entscheiden(uebernehmen) {
        if (!v)
            return;
        setFehler(null);
        try {
            await api.entscheiden(v.id, uebernehmen);
            await onNeu();
            onZurueck(uebernehmen ? "Plan geändert, steht im Verlauf des Plans." : "Nichts geändert.");
        }
        catch (err) {
            setFehler(String(err));
        }
    }
    const erste = v?.vergleich.wochen[0];
    return (_jsxs("section", { className: "plan-tutor", children: [_jsx("p", { children: _jsx("button", { type: "button", className: "verweis", onClick: () => onZurueck(null), children: "\u2190 Zur\u00FCck zum Plan" }) }), _jsx("p", { className: "klein gedaempft", children: v ? (v.quelle === "app" ? "Vorschlag der App" : "Vorschlag des Tutors") : "Mit dem Tutor planen" }), _jsx("h1", { children: v?.vergleich.neu ? (_jsxs(_Fragment, { children: ["Neuer ", _jsx("em", { className: "titelwort", children: "Plan" })] })) : erste ? (_jsxs(_Fragment, { children: ["Woche ", _jsx("em", { className: "titelwort", children: wochenText(erste.ab) })] })) : (_jsxs(_Fragment, { children: ["Was soll anders ", _jsx("em", { className: "titelwort", children: "sein" }), "?"] })) }), v?.grund && _jsx("p", { className: "gedaempft", children: v.grund }), _jsxs("div", { className: "plan-tutor-zwei", children: [_jsxs("div", { children: [!v && _jsx("p", { className: "gedaempft", children: "Schreib oder diktiere unten, was sich \u00E4ndern soll. Der Tutor zeigt dir dann vorher und nachher." }), v && (_jsxs(_Fragment, { children: [_jsx("h2", { children: "Wie voll ist die Woche?" }), v.vergleich.wochen.map((w) => (_jsxs("div", { className: "plan-tutor-woche", children: [v.vergleich.wochen.length > 1 && _jsxs("p", { className: "klein", children: ["Woche ", wochenText(w.ab)] }), w.vorher && _jsx(Last, { titel: "bisher", a: w.vorher, faecher: faecher }), w.ohne_aenderung && _jsx(Last, { titel: "ohne \u00C4nderung", a: w.ohne_aenderung, faecher: faecher }), w.nachher && _jsx(Last, { titel: "Vorschlag", a: w.nachher, faecher: faecher }), w.art === "entfernt" && _jsx("p", { className: "klein gedaempft", children: "Diese Woche f\u00E4llt aus dem Plan." })] }, w.ab))), _jsx("h2", { children: "Was sich \u00E4ndert" }), _jsxs("ul", { className: "home-liste plan-aenderungen", children: [v.vergleich.wochen.flatMap((w) => (w.tage_geaendert ?? []).map((t) => (_jsxs("li", { children: [_jsx("span", { className: "plan-z", children: "\u2192" }), _jsxs("span", { children: [tagText(t.tag), ": ", ART[t.vorher], " \u2192 ", ART[t.nachher]] })] }, t.tag)))), v.vergleich.posten.map((a, i) => (_jsx(Aenderung, { a: a, titel: seite.titel, faecher: faecher }, i)))] }), (v.bedacht?.length || v.nachteile?.length || v.hinweis) && (_jsxs(_Fragment, { children: [_jsx("h2", { children: "Was er bedacht hat" }), _jsxs("ul", { className: "home-liste", children: [(v.bedacht ?? []).map((t) => (_jsxs("li", { children: [_jsx(Haken, {}), " ", _jsx("span", { children: t })] }, t))), (v.nachteile ?? []).map((t) => (_jsxs("li", { children: [_jsx("span", { className: "plan-z", children: "!" }), " ", _jsx("span", { children: t })] }, t)))] }), v.hinweis && _jsx("p", { className: "randnotiz", children: v.hinweis })] }))] }))] }), _jsxs("div", { className: "plan-chat", "aria-live": "polite", children: [_jsx("p", { className: "klein gedaempft", children: "Gespr\u00E4ch" }), gespraech.map((n, i) => (_jsx("p", { className: `plan-blase plan-blase-${n.von}`, children: n.text || "…" }, i)))] })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("form", { className: "plan-leiste", onSubmit: (e) => void senden(e), children: [_jsx("input", { ref: feldRef, "data-testid": "plan-tutor-eingabe", "aria-label": "Was soll anders sein?", placeholder: "Schreib oder diktiere, was anders sein soll \u2026", value: eingabe, onChange: (e) => setEingabe(e.target.value), disabled: denkt }), _jsx(FeldDiktat, { feld: feldRef, wert: eingabe, onWert: setEingabe, deaktiviert: denkt }), _jsx("button", { type: "submit", disabled: denkt || !eingabe.trim(), children: "Senden" }), _jsx("span", { className: "plan-trenn" }), _jsx("button", { type: "button", disabled: !v, onClick: () => void entscheiden(false), children: "Lassen" }), _jsx("button", { type: "button", className: "primaer", disabled: !v, onClick: () => void entscheiden(true), children: "\u00DCbernehmen" })] })] }));
}
