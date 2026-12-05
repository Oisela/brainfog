import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { korrekturStand, korrekturVorschlagHolen, } from "../api";
import { fotoAlsBase64 } from "./foto";
import { punkteText, tutorVorschlagText, zahlText } from "./pruefungen-darstellung";
/**
 * One part sent to the tutor, as an option of the correction. What comes back is a proposal: only
 * `onUebernehmen` fills the fields of the part, and saving them stays the learner's decision.
 */
export function KorrekturTutor({ probe, nr, start, onUebernehmen, }) {
    const [offen, setOffen] = useState(false);
    const [text, setText] = useState("");
    const [foto, setFoto] = useState(null);
    const [stand, setStand] = useState(null);
    const [vorschlag, setVorschlag] = useState(start);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState(null);
    const [kosten, setKosten] = useState(null);
    const gefuellt = useRef(false);
    useEffect(() => setVorschlag(start), [start]);
    // Asked again when the answer changes: the cost shown is the cost of this very answer.
    const hatFoto = foto !== null;
    useEffect(() => {
        if (!offen)
            return;
        let aktuell = true;
        const warte = window.setTimeout(() => {
            korrekturStand(probe, nr, text, hatFoto).then((s) => {
                if (!aktuell)
                    return;
                setStand(s);
                if (!gefuellt.current && s.antwort)
                    setText((t) => t || (s.antwort ?? ""));
                gefuellt.current = true;
            }, (e) => aktuell && setFehler(String(e)));
        }, 200);
        return () => {
            aktuell = false;
            window.clearTimeout(warte);
        };
    }, [offen, probe, nr, text, hatFoto]);
    async function waehleFoto(datei) {
        if (!datei)
            return;
        setFehler(null);
        try {
            setFoto({ name: datei.name, daten: await fotoAlsBase64(datei) });
        }
        catch {
            setFehler("Das Foto ließ sich nicht lesen.");
        }
    }
    async function hole() {
        setLaeuft(true);
        setFehler(null);
        setKosten(null);
        try {
            const e = await korrekturVorschlagHolen(probe, nr, text, foto?.daten ?? null);
            setVorschlag(e.vorschlag);
            setKosten(e.kosten_usd);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    return (
    // The keys of this block are its own: Enter in the text must not save the points of the part.
    _jsxs("details", { className: "probe-text korrektur-tutor", onToggle: (e) => setOffen(e.currentTarget.open), onKeyDown: (e) => e.stopPropagation(), children: [_jsx("summary", { children: "Vom Tutor korrigieren lassen" }), _jsxs("div", { className: "probe-text-inhalt stapel", children: [_jsx("p", { className: "gedaempft klein", children: `Für offene Fragen: Was würde ${stand?.prof ?? "der Professor"} geben? Bei Ja-oder-Nein-Aufgaben reicht deine eigene Korrektur.` }), _jsxs("label", { className: "stapel", children: [_jsx("span", { className: "gedaempft klein", children: "Deine Antwort, getippt" }), _jsx("textarea", { className: "korrektur-antwort", "aria-label": `Antwort zu Teilaufgabe ${nr}`, rows: 4, spellCheck: false, value: text, disabled: laeuft, onChange: (e) => setText(e.target.value) })] }), _jsxs("label", { className: "klein", children: [_jsx("span", { className: "gedaempft", children: foto ? `Foto: ${foto.name} ` : "oder ein Foto deiner Rechnung " }), _jsx("input", { type: "file", accept: "image/*", "aria-label": `Foto zu Teilaufgabe ${nr}`, disabled: laeuft, onChange: (e) => void waehleFoto(e.target.files?.[0]) })] }), foto && _jsx("p", { className: "gedaempft klein", children: "Das Foto geht nur f\u00FCr diesen Aufruf zum Tutor und wird nicht gespeichert." }), stand && !stand.hat_loesung && stand.hat_aufgabe && (_jsx("p", { className: "gedaempft klein", children: "Es gibt keine hinterlegte L\u00F6sung, der Vorschlag bleibt deshalb ungewiss." })), stand?.grund && _jsx("p", { className: "gedaempft klein", children: stand.grund }), _jsxs("div", { className: "zeile-knoepfe", children: [_jsx("button", { disabled: laeuft || !stand?.bereit, onClick: () => void hole(), children: laeuft ? "Der Tutor liest …" : "Vorschlag holen" }), stand?.kosten_usd != null && (_jsx("span", { className: "gedaempft klein", children: `Kostet höchstens ${stand.kosten_usd.toFixed(2)} $.` }))] }), fehler && _jsx("p", { className: "fehler klein", children: fehler }), vorschlag && (_jsxs("div", { className: "korrektur-vorschlag stapel", "data-testid": "korrektur-vorschlag", children: [_jsxs("p", { children: [_jsx("b", { children: tutorVorschlagText(vorschlag) }), vorschlag.begrenzt && _jsxs("span", { className: "gedaempft klein", children: [" \u00B7 auf 0 bis ", zahlText(vorschlag.max), " begrenzt"] })] }), _jsx("p", { children: vorschlag.begruendung }), kosten !== null && _jsx("p", { className: "gedaempft klein", children: `Der Aufruf hat ${kosten.toFixed(2)} $ gekostet.` }), _jsx("p", { className: "gedaempft klein", children: "Das ist ein Vorschlag. Die Entscheidung bleibt bei dir." }), vorschlag.punkte !== null && (_jsx("button", { onClick: () => onUebernehmen(vorschlag), children: `${punkteText(vorschlag.punkte)} ins Feld übernehmen` }))] }))] })] }));
}
