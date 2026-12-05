import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { schreibenAuftragSpeichern, schreibenAuftragTexte, schreibenAuftragUebernehmen, schreibenPunkteVorschlagen, schreibenUeben, } from "./api";
/** "25. 1. 2027" from "2027-01-25"; anything else as it is. */
export function faelligWort(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
    return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : (iso ?? "");
}
/** "300 bis 800 Wörter ohne Literaturverzeichnis", or what is given; `null` without limits. */
export function grenzenText(min, max) {
    if (min === null && max === null)
        return null;
    const wo = min !== null && max !== null ? `${min} bis ${max}` : min !== null ? `mindestens ${min}` : `höchstens ${max}`;
    return `${wo} Wörter ohne Literaturverzeichnis`;
}
const HAKEN = (_jsx("svg", { className: "gl ok", viewBox: "0 0 16 16", "aria-hidden": "true", children: _jsx("path", { d: "M2.5 8.6 6.4 12.4 13.5 3.6" }) }));
const KREIS = (_jsx("svg", { className: "gl", viewBox: "0 0 16 16", "aria-hidden": "true", children: _jsx("circle", { cx: "8", cy: "8", r: "5.5" }) }));
function Punkt({ ok, was, stand }) {
    return (_jsxs("div", { className: "auftrag-punkt", "data-testid": "auftrag-punkt", "data-ok": ok, children: [ok ? HAKEN : KREIS, _jsxs("span", { children: [was, _jsx("small", { children: stand })] })] }));
}
/** What one point says about itself: checked by „Überdenken“ (A4) or not yet. */
function standText(p) {
    const alt = p.veraltet ? " (der Text hat sich seitdem geändert)" : "";
    switch (p.stand) {
        case "erfuellt":
            return `erfüllt${alt}`;
        case "offen":
            return `fehlt noch${p.frage ? `: ${p.frage}` : ""}${alt}`;
        case "unklar":
            return `unklar${p.frage ? `: ${p.frage}` : ""}${alt}`;
        default:
            return "noch nicht geprüft";
    }
}
/** The assignment at the margin: where every point stands, the count from the app. */
export function AuftragListe({ titel, stand, onAendern }) {
    const grenzen = stand && grenzenText(stand.auftrag.woerter_min, stand.auftrag.woerter_max);
    return (_jsxs("section", { className: "schreiben-rand-inhalt", "data-testid": "auftrag", children: [_jsx("h2", { children: "Auftrag" }), stand ? (_jsxs(_Fragment, { children: [_jsxs("p", { className: "leise klein", children: [titel, stand.auftrag.faellig ? `, fällig am ${faelligWort(stand.auftrag.faellig)}` : ""] }), stand.punkte.map((p) => (_jsx(Punkt, { ok: p.stand === "erfuellt", was: p.punkt, stand: standText(p) }, p.punkt))), grenzen && (_jsx(Punkt, { ok: stand.woerter_erfuellt === true, was: grenzen, stand: `${stand.woerter.without_references} Wörter, zählt die App` }))] })) : (_jsx("p", { className: "leise klein", children: "Zu diesem Text gibt es noch keinen Auftrag." })), _jsx("div", { className: "auftrag-knoepfe", children: _jsx("button", { type: "button", onClick: onAendern, children: stand ? "Punkte ändern" : "Auftrag anlegen" }) })] }));
}
const zahl = (s) => (s.trim() === "" ? null : Number(s));
/** „Auftrag anlegen“: the task as he got it, the points (proposed, changed, removed), the limits. */
export function AuftragAnlegen({ text, stand, titelVon, onFertig }) {
    const alt = stand?.auftrag ?? null;
    const [aufgabe, setAufgabe] = useState(alt?.aufgabe ?? "");
    const [punkte, setPunkte] = useState(alt?.punkte ?? []);
    const [min, setMin] = useState(alt?.woerter_min?.toString() ?? "");
    const [max, setMax] = useState(alt?.woerter_max?.toString() ?? "");
    const [faellig, setFaellig] = useState(alt?.faellig ?? "");
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const [andere, setAndere] = useState(null);
    async function vorschlagen() {
        setFehler(null);
        setLaeuft(true);
        try {
            const a = await schreibenPunkteVorschlagen(aufgabe);
            if (a.fehler)
                setFehler(a.fehler);
            else
                setPunkte((alte) => [...alte, ...a.punkte.filter((p) => !alte.includes(p))]);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    async function speichern() {
        setFehler(null);
        const inhalt = {
            aufgabe,
            punkte: punkte.map((p) => p.trim()).filter(Boolean),
            woerter_min: zahl(min),
            woerter_max: zahl(max),
            faellig: faellig.trim() === "" ? null : faellig.trim(),
        };
        try {
            await schreibenAuftragSpeichern(text, inhalt, alt?.stand ?? null);
            onFertig();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function uebernehmen(von) {
        setFehler(null);
        try {
            await schreibenAuftragUebernehmen(von, text);
            onFertig();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function zeigeAndere() {
        try {
            setAndere((await schreibenAuftragTexte()).filter((id) => id !== text));
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("section", { className: "schreiben-rand-inhalt", "data-testid": "auftrag-anlegen", children: [_jsx("h2", { children: "Auftrag anlegen" }), _jsx("label", { className: "leise klein", htmlFor: "auftrag-aufgabe", children: "Die Aufgabe, so wie du sie bekommen hast:" }), _jsx("textarea", { id: "auftrag-aufgabe", rows: 6, value: aufgabe, onChange: (e) => setAufgabe(e.target.value) }), _jsx("div", { className: "auftrag-knoepfe", children: _jsx("button", { type: "button", disabled: laeuft || aufgabe.trim() === "", onClick: () => void vorschlagen(), children: laeuft ? "Schlägt vor …" : "Punkte vorschlagen" }) }), punkte.map((p, i) => (_jsxs("div", { className: "auftrag-punkt-zeile", "data-testid": "auftrag-punkt-zeile", children: [_jsx("input", { "aria-label": `Punkt ${i + 1}`, value: p, onChange: (e) => setPunkte(punkte.map((x, j) => (j === i ? e.target.value : x))) }), _jsx("button", { type: "button", className: "verweis", onClick: () => setPunkte(punkte.filter((_, j) => j !== i)), children: "Entfernen" })] }, i))), _jsxs("div", { className: "auftrag-knoepfe", children: [_jsx("button", { type: "button", className: "verweis", onClick: () => setPunkte([...punkte, ""]), children: "Punkt dazu" }), !alt && (_jsx("button", { type: "button", className: "verweis", onClick: () => void zeigeAndere(), children: "Aus einem anderen Text \u00FCbernehmen" }))] }), andere && (_jsxs("div", { className: "auftrag-andere", "data-testid": "auftrag-andere", children: [andere.length === 0 && _jsx("p", { className: "leise klein", children: "Noch kein anderer Text hat einen Auftrag." }), andere.map((id) => (_jsx("button", { type: "button", className: "verweis", onClick: () => void uebernehmen(id), children: titelVon(id) }, id)))] })), _jsxs("div", { className: "auftrag-grenzen", children: [_jsxs("label", { children: ["W\u00F6rter von", " ", _jsx("input", { "aria-label": "W\u00F6rter von", inputMode: "numeric", value: min, onChange: (e) => setMin(e.target.value) })] }), _jsxs("label", { children: ["bis ", _jsx("input", { "aria-label": "W\u00F6rter bis", inputMode: "numeric", value: max, onChange: (e) => setMax(e.target.value) })] }), _jsxs("label", { children: ["f\u00E4llig ", _jsx("input", { "aria-label": "F\u00E4llig am", type: "date", value: faellig, onChange: (e) => setFaellig(e.target.value) })] })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("div", { className: "auftrag-knoepfe", children: [_jsx("button", { type: "button", className: "primaer", onClick: () => void speichern(), children: "Speichern" }), _jsx("button", { type: "button", onClick: onFertig, children: "Abbrechen" })] })] }));
}
/** "3 mal", "2 mal, 1 mal mit Lösung". */
export function malText(w) {
    return w.mit_loesung > 0 ? `${w.mal} mal, ${w.mit_loesung} mal mit Lösung` : `${w.mal} mal`;
}
/** „Wörter zum Üben“ at the margin: computed from the log, never stored. */
export function UebenListe({ liste }) {
    return (_jsxs("section", { className: "schreiben-rand-inhalt", "data-testid": "ueben", children: [_jsx("h2", { children: "W\u00F6rter zum \u00DCben" }), liste?.length === 0 && _jsx("p", { className: "leise klein", children: "Noch keine. Ein repariertes Wort steht danach hier." }), _jsx("div", { className: "auftrag-liste", children: (liste ?? []).map((w) => (_jsxs("div", { "data-testid": "ueben-wort", children: [w.falsch, " \u2192 ", w.richtig, _jsx("small", { children: malText(w) })] }, `${w.falsch}→${w.richtig}`))) })] }));
}
/** The list for the margin and its length for the coach line. */
export function useUeben(offen, version) {
    const [liste, setListe] = useState(null);
    useEffect(() => {
        let lebt = true;
        schreibenUeben().then((l) => lebt && setListe(l), () => lebt && setListe(null));
        return () => {
            lebt = false;
        };
    }, [offen, version]);
    return liste;
}
