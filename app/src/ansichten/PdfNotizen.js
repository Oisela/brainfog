import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { pdfNotizSetzen, pdfNotizen } from "../api";
import { protokolliere } from "../brett/api";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
const in01 = (n) => Math.min(1, Math.max(0, n));
/**
 * The notes of one PDF, read once for all its pages (0.6, P2): real PDF notes in the file, which the
 * core reads and writes (`lern_core::pdf_notizen`). `neu` changes when they are to be read again
 * (the tutor showed a page). The second value adds one just set.
 */
export function useNotizen(datei, neu, lesen = pdfNotizen) {
    const [notizen, setNotizen] = useState([]);
    const lesenRef = useRef(lesen);
    lesenRef.current = lesen;
    useEffect(() => {
        setNotizen([]);
        // A file read another way without a note loader has no notes.
        if (datei === null)
            return;
        let aktuell = true;
        // A PDF the core cannot read still opens; why it takes no note he learns when he sets one.
        const lade = () => lesenRef.current(datei).then((n) => aktuell && setNotizen(n), () => { });
        void lade();
        // The tutor writes into the file: after each of his rounds the notes are read again.
        let lief = freiSteuerung.laeuft();
        const ab = freiSteuerung.abonniere(() => {
            const jetzt = freiSteuerung.laeuft();
            if (lief && !jetzt)
                void lade();
            lief = jetzt;
        });
        return () => {
            aktuell = false;
            ab();
        };
    }, [datei, neu]);
    return [notizen, (n) => setNotizen((alt) => [...alt, n])];
}
/**
 * The notes of one PDF page, over its canvas (0.6, P2). With `setzen` a click on the page asks for
 * a new one. `@Tutor` in it sends the question to the tutor, who answers in the same note.
 */
export function PdfNotizen({ datei, seite, notizen, onNeu, setzen, start, notizSetzen = pdfNotizSetzen, wo, onEntwurf, onGesetzt, onFehler, }) {
    const [offen, setOffen] = useState(null);
    const [entwurf, setEntwurf] = useState(null);
    const [text, setText] = useState("");
    // The note whose question found no tutor listening.
    const [ungehoert, setUngehoert] = useState(null);
    useEffect(() => {
        if (!setzen && !start)
            setEntwurf(null);
    }, [setzen, start]);
    useEffect(() => {
        if (start)
            setEntwurf({ x: start.x, y: start.y });
    }, [start?.nr]);
    function waehle(e) {
        const r = e.currentTarget.getBoundingClientRect();
        // By keyboard there is no place: the middle of the page.
        onEntwurf?.();
        setEntwurf(e.detail === 0 ? { x: 0.5, y: 0.5 } : { x: in01((e.clientX - r.left) / (r.width || 1)), y: in01((e.clientY - r.top) / (r.height || 1)) });
    }
    function schliesse() {
        setEntwurf(null);
        setText("");
        onGesetzt();
    }
    async function speichere(e) {
        e.preventDefault();
        if (!entwurf || !text.trim())
            return;
        try {
            const [n, frage] = await notizSetzen(datei, seite, entwurf.x, entwurf.y, text);
            onNeu(n);
            setOffen(n.notiz);
            schliesse();
            await protokolliere({ art: "wb_pdf_notiz", seite, wer: "ich", notiz: n.notiz, ...wo });
            if (frage === null)
                return;
            await protokolliere({ art: "wb_pdf_frage", seite, notiz: n.notiz, ...wo });
            if (!sendeAnTutor({ aktion: "weiter", text: frage }))
                setUngehoert(n.notiz);
        }
        catch (f) {
            onFehler(String(f));
        }
    }
    const lage = (n) => ({ left: `${n.x * 100}%`, top: `${n.y * 100}%` });
    // Both marker (above the spot) and note box slide left as the note goes right, staying on the page.
    const schub = (n, y = 0) => ({ transform: `translate(${-n.x * 100}%, ${y}%)` });
    return (_jsxs(_Fragment, { children: [setzen && !entwurf && _jsx("button", { type: "button", className: "pdf-notiz-flaeche", "aria-label": "Stelle f\u00FCr die Notiz w\u00E4hlen", onClick: waehle }), notizen
                .filter((n) => n.seite === seite)
                .map((n) => (_jsxs("div", { className: "pdf-notiz", style: lage(n), children: [_jsx("button", { type: "button", className: "pdf-notiz-marke", style: schub(n, -100), "aria-expanded": offen === n.notiz, onClick: () => setOffen(offen === n.notiz ? null : n.notiz), children: n.wer === "tutor" ? "Notiz vom Tutor" : "Notiz" }), offen === n.notiz && (_jsxs("div", { className: "pdf-notiz-text", style: schub(n), role: "note", children: [n.text, ungehoert === n.notiz && _jsx("p", { className: "gedaempft klein", children: "Der Tutor h\u00F6rt hier gerade nicht zu. Frag ihn auf der Seite \u201ETutor\u201C." })] }))] }, n.notiz))), entwurf && (_jsx("form", { className: "pdf-notiz", style: lage(entwurf), onSubmit: speichere, onKeyDown: (e) => {
                    if (e.key === "Escape")
                        schliesse();
                }, children: _jsxs("div", { className: "pdf-notiz-text", style: schub(entwurf), children: [_jsx("textarea", { "aria-label": "Notiz", autoFocus: true, rows: 3, maxLength: 2000, value: text, placeholder: "Notiz. Mit @Tutor fragst du den Tutor.", onChange: (e) => setText(e.target.value) }), _jsx("button", { type: "submit", disabled: !text.trim(), children: "Speichern" }), _jsx("button", { type: "button", onClick: schliesse, children: "Abbrechen" })] }) }))] }));
}
