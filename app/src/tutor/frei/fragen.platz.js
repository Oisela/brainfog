import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useVerlauf } from "../../brett/api";
import { offenesGespraech } from "../../brett/block";
import { chat } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abonniereDran, planDran } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { fuelle } from "../../design/steckplatz";
import { freiSteuerung } from "./steuerung";
import "./fragen.css";
const brettId = () => tutorBrett.zustand()?.brett ?? null;
const gesendet = () => freiSteuerung.zustand().frage;
const spielt = () => chat.zustand().spielt !== null;
const ZEICHEN = {
    allein: ["✓", "allein gewusst"],
    nachfrage: ["✓", "nach Nachfrage"],
    korrigiert: ["↺", "korrigiert"],
};
/**
 * The tutor's open questions in the tutor window (0.7, A4): In eigenen Worten with its empty,
 * connected points that fill with what he said, Feynman large with the talk on the left and the
 * questions with short answer and tick on the right, Was wäre wenn. All from the board's log.
 */
export function FragenImFenster({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const g = offenesGespraech(useVerlauf(ansicht === "tutor" ? brett : null));
    const frage = useSyncExternalStore(freiSteuerung.abonniere, gesendet);
    // Asked in the same turn as the block before it, it waits until that is played (design).
    const wartet = useSyncExternalStore(chat.abonniere, spielt);
    // One thing in the tutor window (test Z2, Z-E3): his plan proposal is newer than the talk.
    const vorschlag = useSyncExternalStore(abonniereDran, () => !!brett && planDran(brett) === "vorschlag");
    // What he sends while a question stands is its transcript; the log keeps it only in short.
    const [mitschrift, setMitschrift] = useState({});
    const jetzt = useRef(undefined);
    jetzt.current = g?.fragen.at(-1)?.frage;
    useEffect(() => {
        const f = jetzt.current;
        if (f && frage)
            setMitschrift((m) => ({ ...m, [f]: [...(m[f] ?? []), frage] }));
    }, [frage]);
    if (!g || wartet || (vorschlag && !frage))
        return null;
    // Every question of the talk judged and his turn over: the window is small again (A5, design "Lektion" 2.15).
    if (g.form === "feynman" && !frage && g.fragen.every((f) => f.urteil))
        return null;
    const du = (f) => (mitschrift[f.frage] ?? (f.kurz ? [f.kurz] : [])).map((t, i) => (_jsxs("p", { className: "frage-du", children: [_jsx("b", { children: "Du" }), " ", _jsx(Text, { text: t })] }, i)));
    if (g.form === "feynman")
        return (_jsxs("div", { className: "frage-offen frage-feynman", "data-testid": "frage-offen", children: [_jsxs("div", { className: "frage-gespraech", children: [_jsx("p", { className: "frage-kopf", children: "Gespr\u00E4ch" }), g.fragen.map((f) => (_jsxs("div", { children: [_jsx("p", { className: "frage-text", children: _jsx(Text, { text: f.text }) }), du(f)] }, f.frage)))] }), _jsxs("div", { className: "frage-liste", children: [_jsx("p", { className: "frage-kopf", children: "Fragen" }), _jsx("ul", { children: g.fragen.map((f) => {
                                const [zeichen, titel] = (f.urteil && ZEICHEN[f.urteil]) || ["○", "offen"];
                                return (_jsxs("li", { children: [_jsx("span", { className: `frage-zeichen ${f.urteil ?? "offen"}`, role: "img", "aria-label": titel, title: titel, children: zeichen }), _jsxs("span", { children: [_jsx(Text, { text: f.text }), f.kurz && (_jsx("small", { children: _jsx(Text, { text: f.kurz }) }))] })] }, f.frage));
                            }) })] })] }));
    const f = g.fragen[0];
    const voll = f.punkte?.filter((p) => p.gesagt !== null).length ?? 0;
    return (_jsxs("div", { className: "frage-offen", "data-testid": "frage-offen", children: [_jsxs("p", { className: "frage-kopf", children: [_jsx("span", { children: g.form === "eigene_worte" ? "In eigenen Worten" : "Was wäre wenn" }), f.punkte && (_jsxs("span", { children: [voll, " von ", f.punkte.length] }))] }), _jsx("p", { className: "frage-text", children: _jsx(Text, { text: f.text }) }), f.punkte && (_jsx("ol", { className: "frage-punkte", children: f.punkte.map((p, i) => (_jsxs("li", { className: p.gesagt === null ? "frage-punkt" : "frage-punkt voll", children: [_jsx("span", { className: "frage-punkt-kreis", "aria-hidden": "true" }), p.gesagt === null ? _jsx("span", { className: "frage-punkt-offen", children: "noch offen" }) : _jsx(Text, { text: p.gesagt || p.text })] }, i))) })), du(f)] }));
}
fuelle("inhalt", FragenImFenster);
