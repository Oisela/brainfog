import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { beobachteFeedback, feedbackLage, fordereFeedbackAn } from "./anfrage";
import { auswahlAktionenFuer } from "./auswahl-aktionen";
import { FEEDBACK_UI, rahmenAus, zielAusAuswahl } from "./markierung";
import { beobachteTutorAnfragen, sendeAnTutor, tutorHoertZu } from "../tutor/anfrage";
/** Holding the button this long starts marking (touch has no right click). */
export const LANG_MS = 500;
const AUSWAHL_MIN = 2;
/**
 * Where the floating selection menu may appear: a real text selection in the app (including the
 * Markdown note editor `.cm-content`, but not plain form fields or the feedback UI).
 */
export function auswahlZiel(sel) {
    if (!sel || sel.isCollapsed || sel.rangeCount === 0)
        return null;
    const text = sel.toString().trim();
    if (text.length < AUSWAHL_MIN)
        return null;
    const range = sel.getRangeAt(0);
    const knoten = range.commonAncestorContainer;
    const um = knoten instanceof Element ? knoten : knoten.parentElement;
    if (!um || um.closest(`[${FEEDBACK_UI}]`))
        return null;
    if (!um.closest(".cm-content") && um.closest("input, textarea, [contenteditable]"))
        return null;
    const r = range.getBoundingClientRect();
    return { text, rahmen: rahmenAus(r), um };
}
function kopiereText(text) {
    if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(() => { });
    }
    else {
        document.execCommand?.("copy");
    }
}
/**
 * The small round feedback button in the bottom right corner of every view, and the compact
 * floating toolbar next to a text selection (highlight, note, copy, ask tutor, feedback).
 */
export function FeedbackSymbol() {
    const { bereit, offen } = useSyncExternalStore(beobachteFeedback, feedbackLage);
    const tutorAktiv = useSyncExternalStore(beobachteTutorAnfragen, tutorHoertZu);
    const [auswahl, setAuswahl] = useState(null);
    const [unter, setUnter] = useState(null);
    const [frage, setFrage] = useState("");
    const lang = useRef(undefined);
    const warLang = useRef(false);
    const unterRef = useRef(unter);
    unterRef.current = unter;
    function schliesseAuswahl() {
        setAuswahl(null);
        setUnter(null);
        setFrage("");
    }
    useEffect(() => {
        const onWechsel = () => {
            // Focusing the tutor question input inside the popup clears the document selection: keep it open.
            if (unterRef.current === "tutor" && document.activeElement?.closest(`[${FEEDBACK_UI}]`))
                return;
            setAuswahl(auswahlZiel(document.getSelection()));
            setUnter(null);
            setFrage("");
        };
        document.addEventListener("selectionchange", onWechsel);
        return () => {
            document.removeEventListener("selectionchange", onWechsel);
            window.clearTimeout(lang.current);
        };
    }, []);
    useEffect(() => {
        if (!unter)
            return;
        const onTaste = (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setUnter(null);
            }
        };
        const onKlick = (e) => {
            if (!(e.target instanceof Element) || !e.target.closest(`[${FEEDBACK_UI}]`))
                schliesseAuswahl();
        };
        window.addEventListener("keydown", onTaste, true);
        document.addEventListener("pointerdown", onKlick);
        return () => {
            window.removeEventListener("keydown", onTaste, true);
            document.removeEventListener("pointerdown", onKlick);
        };
    }, [unter]);
    if (!bereit || offen)
        return null;
    const ui = { [FEEDBACK_UI]: "" };
    const aktionen = auswahl ? auswahlAktionenFuer(auswahl.um) : null;
    function druecken(e) {
        if (e.button !== 0)
            return;
        warLang.current = false;
        window.clearTimeout(lang.current);
        lang.current = window.setTimeout(() => {
            warLang.current = true;
            fordereFeedbackAn({ markieren: true });
        }, LANG_MS);
    }
    function loslassen() {
        window.clearTimeout(lang.current);
    }
    function sendeStelle(zusatz) {
        if (!auswahl)
            return;
        const f = zusatz.trim();
        const text = f ? `„${auswahl.text}“\n\n${f}` : `„${auswahl.text}“`;
        sendeAnTutor({ aktion: "weiter", text });
        schliesseAuswahl();
    }
    function onFrageSenden(e) {
        e.preventDefault();
        sendeStelle(frage);
    }
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "feedback-symbol", "data-testid": "feedback-symbol", "aria-label": "Feedback", title: "Feedback (Strg+Umschalt+M). Rechtsklick: Stelle markieren", ...ui, onPointerDown: druecken, onPointerUp: loslassen, onPointerLeave: loslassen, onPointerCancel: loslassen, onClick: () => {
                    // The long press already went to marking; its release is no second request.
                    if (warLang.current) {
                        warLang.current = false;
                        return;
                    }
                    fordereFeedbackAn();
                }, onContextMenu: (e) => {
                    e.preventDefault();
                    fordereFeedbackAn({ markieren: true });
                }, children: _jsx(SymbolBild, { name: "feedback" }) }), auswahl && (_jsxs("div", { className: "feedback-auswahl", role: "toolbar", "aria-label": "Aktionen f\u00FCr markierten Text", style: {
                    left: Math.max(8, Math.min(auswahl.rahmen.x + auswahl.rahmen.b, innerWidth - 260)),
                    top: Math.max(8, Math.min(auswahl.rahmen.y + auswahl.rahmen.h + 6, innerHeight - 140)),
                }, ...ui, 
                // Keep the selection intact for toolbar buttons, but let the tutor question input take focus.
                onMouseDown: (e) => {
                    if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))
                        e.preventDefault();
                }, children: [aktionen?.markiere && (_jsxs("div", { className: "feedback-auswahl-punkt", children: [_jsx("button", { type: "button", className: "feedback-auswahl-symbol", "aria-label": "Markieren", title: "Markieren", "aria-expanded": aktionen.farben?.length ? unter === "farben" : undefined, onClick: () => {
                                    if (aktionen.farben?.length) {
                                        setUnter((u) => (u === "farben" ? null : "farben"));
                                    }
                                    else {
                                        aktionen.markiere?.(undefined);
                                        schliesseAuswahl();
                                    }
                                }, children: _jsx(SymbolBild, { name: "textmarker", groesse: 16 }) }), unter === "farben" && aktionen.farben && (_jsx("div", { className: "feedback-farben-menue", role: "group", "aria-label": "Markierungsfarbe", children: aktionen.farben.map((f) => (_jsx("button", { type: "button", className: "feedback-farbe", "aria-label": `Markieren: ${f.name}`, title: f.name, style: { "--marker-farbe": f.hex }, onClick: () => {
                                        aktionen.markiere?.(f.hex);
                                        schliesseAuswahl();
                                    } }, f.hex))) }))] })), aktionen?.whiteboard && (_jsx("button", { type: "button", className: "feedback-auswahl-symbol", "aria-label": "Aufs Whiteboard", title: "Aufs Whiteboard legen", onClick: () => {
                            aktionen.whiteboard?.();
                            schliesseAuswahl();
                        }, children: _jsx(SymbolBild, { name: "ausschnitt", groesse: 16 }) })), aktionen?.notiz && (_jsx("button", { type: "button", className: "feedback-auswahl-symbol", "aria-label": "Notiz", title: "Notiz", onClick: () => {
                            aktionen.notiz?.(auswahl.rahmen, auswahl.um);
                            schliesseAuswahl();
                        }, children: _jsx(SymbolBild, { name: "notizen", groesse: 16 }) })), _jsx("button", { type: "button", className: "feedback-auswahl-symbol", "aria-label": "Kopieren", title: "Kopieren", onClick: () => {
                            kopiereText(auswahl.text);
                            schliesseAuswahl();
                        }, children: _jsx(SymbolBild, { name: "kopieren", groesse: 16 }) }), tutorAktiv && (_jsxs("div", { className: "feedback-tutor-punkt", children: [_jsx("button", { type: "button", className: "feedback-auswahl-symbol feedback-tutor-knopf", "aria-label": "Tutor fragen", title: "Tutor fragen", "aria-expanded": unter === "tutor", onClick: () => setUnter((u) => (u === "tutor" ? null : "tutor")), children: _jsx(SymbolBild, { name: "tutor", groesse: 16 }) }), unter === "tutor" && (_jsxs("div", { className: "feedback-tutor-menue", children: [_jsxs("form", { className: "feedback-tutor-form", onSubmit: onFrageSenden, children: [_jsx("input", { type: "text", "data-testid": "tutor-frage-feld", "aria-label": "Frage zur Stelle", placeholder: "Frage zur Stelle \u2026", value: frage, onChange: (e) => setFrage(e.target.value) }), _jsx("button", { type: "submit", className: "primaer", children: "Senden" })] }), _jsxs("div", { className: "feedback-tutor-aktionen", children: [_jsx("button", { type: "button", "data-testid": "tutor-sofort-senden", onClick: () => sendeStelle(""), children: "Nur Stelle senden" }), _jsx("button", { type: "button", onClick: () => {
                                                    sendeAnTutor({ aktion: "erklaeren", text: auswahl.text });
                                                    schliesseAuswahl();
                                                }, children: "Erkl\u00E4ren" }), _jsx("button", { type: "button", onClick: () => {
                                                    sendeAnTutor({ aktion: "uebersetzen", text: auswahl.text });
                                                    schliesseAuswahl();
                                                }, children: "\u00DCbersetzen" })] })] }))] })), _jsx("button", { type: "button", className: "feedback-auswahl-symbol feedback-kommentieren", "aria-label": "Feedback", title: "Feedback", onClick: () => {
                            fordereFeedbackAn({ markierung: zielAusAuswahl(auswahl.text, auswahl.rahmen, auswahl.um) });
                            schliesseAuswahl();
                        }, children: _jsx(SymbolBild, { name: "feedback", groesse: 16 }) })] }))] }));
}
