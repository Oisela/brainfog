import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useSyncExternalStore } from "react";
import { chat } from "../brett/chat";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { kontext, planWeiter, usePlanStand } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { abgehakt, aktuelleFrage, fertig, fragenAntworten, useZettel, VORWISSEN_SATZ, zettelApi, } from "./zettel.api";
import "./zettel.css";
/** Meanings, not tones (v0.8.md): prior knowledge blue, questions violet, all done green. */
function farbe(s) {
    const f = fertig(s)
        ? "allein"
        : s.zettelart === "frage"
            ? "skript"
            : "aufgabe";
    return {
        "--c": `var(--farbe-${f})`,
        "--s": `var(--farbe-${f}-soft)`,
    };
}
/** Circle label plus what the tutor does with it (v0.8.md, I3; entwurf „Lektion: Vorwissen“). */
const WORT = {
    sitzt: "sitzt · überspringe ich",
    unsicher: "lange her oder mit Hilfe · frage ich kurz ab",
    neu: "neu · erkläre ich von Grund auf",
};
function Zeichen({ s, e }) {
    if (s.zettelart === "frage")
        return (_jsx("span", { className: `zettel-haken${e.abgehakt ? " ja" : ""}`, children: e.abgehakt ? "✓" : "" }));
    const st = e.abgehakt ? "sitzt" : (e.stand ?? "neu");
    return (_jsx("span", { className: `zettel-kreis ${st}`, children: st === "sitzt" ? "✓" : "" }));
}
/**
 * The slip at the right edge (0.8, I1; entwurf v0.8 „Lektion: Vorwissen“, „Fragen-Zettel“): only
 * the state to tick off, never an explanation. Hans writes it; a tap on the sign changes an
 * entry (circle round, question ticked), a tap on the text goes to its tile on the board.
 */
export function ZettelRand({ brett }) {
    const s = useZettel(brett);
    if (!brett || !s?.offen)
        return null;
    const titel = s.zettelart === "frage" ? "Deine Fragen" : "Vorwissen";
    const aktuell = aktuelleFrage(s);
    const hinweis = s.zettelart === "frage"
        ? s.eintraege.some((e) => e.kachel)
            ? "Antippen springt zur Antwort auf dem Whiteboard."
            : "So viele Fragen, wie du hast."
        : "Du redest einfach. Hans schreibt mit. Antippen ändert einen Eintrag.";
    return (_jsxs("aside", { className: "zettel", style: farbe(s), "aria-label": `Zettel: ${titel}`, "data-testid": "zettel", children: [_jsxs("h4", { children: [_jsxs("span", { children: ["Zettel \u00B7 ", titel] }), _jsxs("span", { className: "zettel-zahl", children: [abgehakt(s), " / ", s.eintraege.length] })] }), _jsxs("ul", { children: [s.eintraege.map((e) => {
                        const dran = aktuell?.eintrag === e.eintrag;
                        const wie = s.zettelart === "frage"
                            ? e.abgehakt
                                ? "geklärt"
                                : "abhaken"
                            : `${WORT[e.stand ?? "neu"]}, antippen zum Ändern`;
                        return (_jsxs("li", { className: dran
                                ? "zettel-aktuell"
                                : e.abgehakt
                                    ? "abgehakt"
                                    : undefined, children: [_jsx("button", { type: "button", className: "zettel-zeichen", "aria-label": `${e.text}: ${wie}`, onClick: () => void zettelApi.tippen(brett, e.eintrag).catch(() => { }), children: _jsx(Zeichen, { s: s, e: e }) }), e.kachel ? (_jsxs("button", { type: "button", className: "zettel-text verweis", onClick: () => document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: e.kachel })), children: [e.nummer != null && _jsxs("b", { children: [e.nummer, " "] }), e.text, dran && _jsx("small", { children: "wird gerade besprochen" })] })) : (_jsxs("span", { className: "zettel-text", children: [e.nummer != null && _jsxs("b", { children: [e.nummer, " "] }), e.text, e.stand ? (_jsx("small", { children: e.hinweis
                                                ? `${e.hinweis} · ${WORT[e.abgehakt ? "sitzt" : e.stand].split(" · ")[1]}`
                                                : WORT[e.abgehakt ? "sitzt" : e.stand] })) : (e.hinweis && _jsx("small", { children: e.hinweis }))] }))] }, e.eintrag));
                    }), s.zettelart === "frage" && !fertig(s) && (_jsx("li", { className: "zettel-naechste", children: "n\u00E4chste Frage \u2026" }))] }), _jsx("p", { className: "zettel-hinweis", children: hinweis })] }));
}
/** Starts dictation; the text field only gets focus when the microphone is unavailable. */
function sagen() {
    const mik = document.querySelector('[data-testid="diktat-knopf"]');
    if (mik && !mik.disabled)
        mik.click();
    else
        document
            .querySelector('[data-testid="frei-feld"]')
            ?.focus();
}
/**
 * Action buttons in the tutor window while a slip is open (0.8, I2/I3):
 * - Prior knowledge at the start of a lesson (never in „Frei“, never once a step started):
 *   „Sagen“, „Stimmt so“, „Überspringen ›“.
 * - Question slip: collecting („Frage sagen“, „Das waren alle“, „Doch klar ›“) or discussing
 *   („Klar, abhaken“, „Noch nicht“).
 */
export function ZettelKnoepfe({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
    const brettId = ansicht === "tutor" ? (brett?.brett ?? null) : null;
    const s = useZettel(brettId);
    const p = usePlanStand(brettId);
    const z = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
    const nochNichtBegonnen = !!p?.schritte.every((x) => x.stand === "kommend");
    const vorwissenAktiv = !!brettId &&
        s?.zettelart === "vorwissen" &&
        s.offen &&
        p?.ablauf === "lektion" &&
        nochNichtBegonnen;
    useEffect(() => {
        if ((!vorwissenAktiv || z.frage !== null) &&
            chat.zustand().satz === VORWISSEN_SATZ) {
            chat.setze({ satz: null });
        }
        else if (vorwissenAktiv &&
            z.frage === null &&
            (z.stand?.verlauf.length ?? 0) === 0 &&
            chat.zustand().satz === null) {
            chat.setze({ satz: VORWISSEN_SATZ });
        }
    }, [vorwissenAktiv, z.frage, z.stand?.verlauf.length]);
    if (!brettId || !s?.offen)
        return null;
    if (s.zettelart === "vorwissen") {
        if (!vorwissenAktiv)
            return null;
        return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", onClick: sagen, children: "Sagen" }), _jsx("button", { type: "button", onClick: () => {
                        chat.setze({ satz: null });
                        void freiSteuerung.frage("Stimmt so.", kontext(brettId));
                    }, children: "Stimmt so" }), _jsx("button", { type: "button", className: "hans-knopf-leise", onClick: () => {
                        chat.setze({ satz: null });
                        void zettelApi
                            .ueberspringen(brettId)
                            .then(() => planWeiter(brettId))
                            .catch(() => { });
                    }, children: "\u00DCberspringen \u203A" })] }));
    }
    const aktuell = aktuelleFrage(s);
    if (aktuell) {
        const nr = aktuell.nummer ?? 1;
        const nochOffen = s.eintraege.filter((e) => !e.abgehakt && e.eintrag !== aktuell.eintrag).length;
        return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", onClick: async () => {
                        // Written before the round builds its context, or the tutor ticks it off again.
                        await zettelApi.tippen(brettId, aktuell.eintrag).catch(() => { });
                        sendeAnTutor({
                            aktion: "weiter",
                            text: nochOffen > 0
                                ? `Frage ${nr} ist klar, abgehakt. Weiter mit der nächsten Frage.`
                                : `Frage ${nr} ist klar, alle Fragen abgehakt.`,
                        });
                    }, children: "Klar, abhaken" }), _jsx("button", { type: "button", onClick: () => sendeAnTutor({
                        aktion: "weiter",
                        text: `Frage ${nr} ist mir noch nicht klar.`,
                    }), children: "Noch nicht" })] }));
    }
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", onClick: sagen, children: "Frage sagen" }), s.eintraege.length > 0 && (_jsx("button", { type: "button", onClick: () => sendeAnTutor({
                    aktion: "weiter",
                    text: "Das waren alle Fragen. Lass sie uns nacheinander durchgehen.",
                }), children: "Das waren alle" })), _jsx("button", { type: "button", className: "hans-knopf-leise", onClick: () => void zettelApi.schliessen(brettId).catch(() => { }), children: "Doch klar \u203A" })] }));
}
/**
 * Violet number badge and left accent bar on every answer tile of a question slip (0.8, I2;
 * entwurf/v0.8 „Fragen-Zettel“). Stays on the whiteboard after the slip closes.
 */
export function ZettelAntworten({ stand, kisten }) {
    const antworten = fragenAntworten(stand.id);
    if (!antworten.length)
        return null;
    return (_jsx(_Fragment, { children: antworten.map((a) => {
            const k = kisten.get(a.kachel);
            if (!k)
                return null;
            return (_jsx("div", { className: "zettel-antwort", style: { left: k.x, top: k.y, height: k.h }, title: `Frage ${a.nummer}: ${a.text}`, children: _jsx("span", { className: "zettel-antwort-nr", "aria-label": `Antwort zu Frage ${a.nummer}`, children: a.nummer }) }, a.kachel));
        }) }));
}
/** The count in the top bar: „Vorwissen 1 von 3“, „Fragen 2 von 2 ✓“. */
export function ZettelMarke({ brett }) {
    const s = useZettel(brett);
    if (!s || !s.eintraege.length || !(s.offen || fertig(s)))
        return null;
    const wort = s.zettelart === "frage" ? "Fragen" : "Vorwissen";
    return (_jsxs("span", { className: "plan-marke", style: farbe(s), "data-testid": "zettel-marke", children: [wort, " ", abgehakt(s), " von ", s.eintraege.length, fertig(s) && " ✓"] }));
}
