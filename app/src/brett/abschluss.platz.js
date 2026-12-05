import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { SymbolBild } from "../design/SymbolBild";
import { useEffect, useState, useSyncExternalStore } from "react";
import { alteAnordnung, blattVon, confirmClosing, inPixeln, latestProposal, letzteRechnung, letzterAbschluss, readClosingProposal, loesungSpeichern, mindmap, raeumeAuf, schoeneLoesung, zugeklappt } from "./abschluss";
import { tauriBrettApi, useVerlauf } from "./api";
import { chat } from "./chat";
import { huelle, mitte, randpunkt } from "./geometrie";
import { Text } from "./karten";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { fuelle } from "../design/steckplatz";
import "./abschluss.css";
/** "Aufräumen" in the head of the whiteboard (0.7, A6): the mind map, and "Alte Anordnung" back to before it. */
export function AufraeumenKnopf({ brett }) {
    const an = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
    const [fehler, setFehler] = useState(null);
    // One call at a time: a second press would log a tidying that moved nothing, and "Alte Anordnung" would take nothing back.
    const [laeuft, setLaeuft] = useState(false);
    if (!brett)
        return null;
    const klick = () => {
        setFehler(null);
        setLaeuft(true);
        (an ? alteAnordnung(brett) : raeumeAuf(brett)).catch((e) => setFehler(String(e))).finally(() => setLaeuft(false));
    };
    return (_jsxs("div", { className: "wb-kopf-teil wb-kopf-aufraeumen", children: [_jsxs("button", { type: "button", className: "wb-kopf-symbol mit-symbol", "aria-pressed": an, title: an ? "Zurück zur Anordnung vor dem Aufräumen" : "Aufräumen: als Mindmap ordnen; nichts wird gelöscht", disabled: laeuft, onClick: klick, children: [_jsx(SymbolBild, { name: an ? "zurueck" : "uebersicht" }), _jsx("span", { className: "brett-wort", children: an ? "Alte Anordnung" : "Aufräumen" })] }), fehler && (_jsx("span", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
// Five colours as in the design (lehren/, Aufräumen), the theme's series colours.
const astfarbe = (i) => `var(--x${(i % 5) + 1})`;
/** The mind map above the tiles: the title in the middle, a line to every branch, what was discarded folded. */
function MindmapEbene({ stand, kisten }) {
    const z = useSyncExternalStore(mindmap.abonniere, mindmap.zustand);
    if (z?.brett !== stand.id)
        return null;
    const { karte, auf } = z;
    const kern = inPixeln(karte.kiste);
    const zu = zugeklappt(karte, auf);
    const klappe = (ids) => mindmap.setze({ ...z, auf: ids.some((id) => auf.includes(id)) ? auf.filter((id) => !ids.includes(id)) : [...auf, ...ids] });
    return (_jsxs(_Fragment, { children: [_jsx("svg", { className: "mindmap-linien", "aria-hidden": "true", children: karte.aeste.map((a, i) => {
                    if (zu.includes(a))
                        return null;
                    // Where the tiles are drawn (measured), else where the core guessed them.
                    const k = huelle(a.ids.flatMap((id) => kisten.get(id) ?? [])) ?? inPixeln(a.kiste);
                    const [x1, y1] = randpunkt(kern, mitte(k));
                    const [x2, y2] = randpunkt(k, mitte(kern));
                    return _jsx("line", { x1: x1, y1: y1, x2: x2, y2: y2, style: { stroke: astfarbe(i) } }, i);
                }) }), _jsx("div", { className: "mindmap-mitte", style: { left: kern.x, top: kern.y, minWidth: kern.b, minHeight: kern.h }, children: karte.mitte }), karte.aeste.map((a, i) => {
                const verworfen = a.ids.filter((id) => karte.eingeklappt.includes(id));
                if (!verworfen.length)
                    return null;
                const offen = !zu.includes(a);
                const k = inPixeln(a.kiste);
                return (_jsxs("button", { type: "button", className: `mindmap-verworfen${offen ? " offen" : ""}`, style: { left: k.x, top: k.y }, "aria-expanded": offen, 
                    // The click is the button's, not the start of a pan.
                    onPointerDown: (e) => e.stopPropagation(), onClick: () => klappe(verworfen), children: ["Verworfen \u00B7 ", offen ? "einklappen ▾" : "eingeklappt ▸"] }, i));
            })] }));
}
/** Tells the tiles which calculation is the clean solution (K5f); draws nothing. */
export function MerktLoesung({ stand }) {
    const kachel = letzteRechnung(stand, useVerlauf(stand.id));
    useEffect(() => schoeneLoesung.setze(stand.id, kachel), [stand.id, kachel]);
    return null;
}
/**
 * "Speichern" at the clean solution (0.7, A6, test point 30): as Markdown or PDF into the folder of
 * its sheet. Which sheet is looked up at the click, so no tile reads the log for it; an exercise's
 * own sheet the core knows (K5f).
 */
export function LoesungSpeichern({ el, brett }) {
    // Each format once: a second click would lay "… Lösung 2.md" beside it.
    const [fertig, setFertig] = useState([]);
    const [fehler, setFehler] = useState(null);
    const loesung = useSyncExternalStore(schoeneLoesung.abonniere, () => schoeneLoesung.zustand(brett));
    if (el.art !== "rechnung" || el.id !== loesung)
        return null;
    async function speichere(pdf) {
        setFehler(null);
        try {
            const blatt = blattVon(await tauriBrettApi.verlauf(brett), el.id, pdfLeiste.zustand().pdf?.kennung);
            const pfad = await loesungSpeichern(brett, el.id, blatt, pdf);
            setFertig((f) => [...f, pfad]);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const zuletzt = fertig.at(-1);
    const knoepfe = [
        [false, "Markdown", ".md"],
        [true, "PDF", ".pdf"],
    ];
    return (_jsxs(_Fragment, { children: [knoepfe.map(([pdf, name, endung]) => !fertig.some((p) => p.endsWith(endung)) && (_jsxs("button", { type: "button", className: "loesung-speichern", "aria-label": `Schöne Lösung als ${name} speichern`, title: `Als ${name} in den Ordner des Blatts`, onClick: () => void speichere(pdf), children: ["\u2193 ", name] }, name))), zuletzt && (_jsxs("span", { className: "loesung-gespeichert", role: "status", title: zuletzt, children: ["Gespeichert: ", zuletzt.split("/").at(-1)] })), fehler && (_jsx("span", { className: "loesung-gespeichert fehler", role: "alert", children: fehler }))] }));
}
const brettId = () => tutorBrett.zustand()?.brett ?? null;
const spielt = () => chat.zustand().spielt !== null;
const LISTEN = [
    ["allein", "Allein gewusst"],
    ["mit_hilfe", "Mit Hilfe"],
    ["offen", "Noch offen"],
];
/**
 * Zusammenfassen in the tutor window (0.7, A6): what stuck, as the tutor wrote it into the log
 * (`wb_abschluss`): the three lists and the picture that helped. Until he goes on, or closed.
 */
export function WasHaengenBlieb({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const verlauf = useVerlauf(ansicht === "tutor" ? brett : null);
    const a = letzterAbschluss(verlauf);
    const proposal = latestProposal(verlauf);
    // Written in the same turn as the block that sums up: it waits until that is played.
    const wartet = useSyncExternalStore(chat.abonniere, spielt);
    // The map needs the room (design: the tutor window is small beside it); back on the board it shows again.
    const karte = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
    const [zu, setZu] = useState(null);
    const [closedProposal, setClosedProposal] = useState(null);
    if (ansicht !== "tutor" || wartet || karte)
        return null;
    if (brett && proposal && closedProposal !== proposal.revision) {
        return _jsx(ClosingProposal, { board: brett, plan: proposal.plan, decided: proposal.decided, onClose: () => setClosedProposal(proposal.revision) }, proposal.revision);
    }
    if (!a || zu === a.t)
        return null;
    return (_jsxs("div", { className: "frage-offen abschluss", "data-testid": "abschluss", children: [_jsxs("p", { className: "frage-kopf", children: [_jsx("span", { children: "Was h\u00E4ngen blieb" }), _jsx("button", { type: "button", className: "abschluss-zu", "aria-label": "Schlie\u00DFen", title: "Schlie\u00DFen", onClick: () => setZu(a.t), children: "\u2715" })] }), _jsx("div", { className: "abschluss-listen", children: LISTEN.map(([feld, titel]) => (_jsxs("section", { className: `abschluss-${feld}`, children: [_jsx("h4", { children: titel }), _jsxs("ul", { children: [a[feld].map((t, i) => (_jsx("li", { children: _jsx(Text, { text: t }) }, i))), !a[feld].length && _jsx("li", { className: "gedaempft", children: "\u2013" })] })] }, feld))) }), typeof a.gedankenbild === "string" && (_jsxs("p", { className: "abschluss-bild", children: [_jsx("b", { children: "Gedankenbild" }), " ", _jsx(Text, { text: a.gedankenbild })] }))] }));
}
const MARK_LABELS = {
    auswendig: "Auswendig",
    formelblatt: "Formelblatt",
    hergeleitet: "Hergeleitet",
};
function ClosingProposal({ board, plan, decided, onClose }) {
    const [proposal, setProposal] = useState(null);
    const [error, setError] = useState(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (decided)
            return;
        let cancelled = false;
        readClosingProposal(board).then((v) => { if (!cancelled && v?.plan === plan)
            setProposal(v); }, (e) => { if (!cancelled)
            setError(String(e)); });
        return () => { cancelled = true; };
    }, [board, plan, decided, attempt]);
    if (decided || proposal?.entschieden) {
        return (_jsx("div", { className: "frage-offen abschluss", children: _jsxs("p", { className: "frage-kopf", children: [_jsx("span", { role: "status", children: "Abschluss gespeichert." }), _jsx("button", { type: "button", className: "abschluss-zu", "aria-label": "Schlie\u00DFen", onClick: onClose, children: "\u2715" })] }) }));
    }
    if (error) {
        return (_jsxs("div", { className: "frage-offen abschluss", children: [_jsx("p", { className: "fehler klein", role: "alert", children: error }), _jsx("button", { type: "button", onClick: () => { setError(null); setAttempt((n) => n + 1); }, children: "Vorschlag erneut laden" })] }));
    }
    return proposal && _jsx(ClosingDecision, { board: board, proposal: proposal, onSaved: () => setProposal({ ...proposal, entschieden: true }) });
}
function ClosingDecision({ board, proposal, onSaved }) {
    const [memory, setMemory] = useState(() => proposal.merken.map((text) => ({ text, keep: true })));
    const [cards, setCards] = useState(() => proposal.karten.map((karte) => ({ ...karte, keep: true })));
    const [formulas, setFormulas] = useState(() => proposal.formeln.map(({ formel, marke }) => ({ formel, marke })));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    async function confirm() {
        if (saving)
            return;
        setError(null);
        setSaving(true);
        try {
            await confirmClosing(board, proposal.plan, {
                merken: memory.filter((m) => m.keep).map((m) => m.text.trim()),
                karten: cards.filter((k) => k.keep).map(({ keep: _keep, ...karte }) => karte),
                formeln: formulas,
            });
            onSaved();
        }
        catch (e) {
            setError(String(e));
            setSaving(false);
        }
    }
    return (_jsxs("form", { className: "frage-offen abschluss closing-proposal", "aria-busy": saving, onSubmit: (e) => { e.preventDefault(); void confirm(); }, children: [_jsx("h4", { className: "frage-kopf", children: "Vorschl\u00E4ge zum Abschluss" }), _jsxs("fieldset", { disabled: saving, children: [memory.length > 0 && _jsxs("section", { children: [_jsx("h5", { children: "Merken" }), memory.map(({ text, keep }, i) => (_jsxs("div", { className: "closing-point", children: [_jsxs("label", { children: [_jsx("input", { type: "checkbox", "aria-label": `Merkpunkt ${i + 1} behalten`, checked: keep, onChange: (e) => setMemory(memory.map((m, j) => j === i ? { ...m, keep: e.target.checked } : m)) }), " ", "Behalten"] }), _jsx("textarea", { "aria-label": `Merkpunkt ${i + 1}`, rows: 2, required: true, disabled: !keep, value: text, onChange: (e) => setMemory(memory.map((m, j) => j === i ? { ...m, text: e.target.value } : m)) })] }, i)))] }), cards.length > 0 && _jsxs("section", { children: [_jsx("h5", { children: "Karten" }), cards.map(({ art, frage, loesung, warum, keep }, i) => (_jsxs("div", { className: "closing-point", children: [_jsxs("label", { children: [_jsx("input", { type: "checkbox", "aria-label": `Karte ${i + 1} behalten`, checked: keep, onChange: (e) => setCards(cards.map((k, j) => j === i ? { ...k, keep: e.target.checked } : k)) }), " ", art === "mc" ? "Auswahlkarte" : "Formelkarte", " behalten"] }), _jsxs("label", { children: ["Frage", _jsx("textarea", { "aria-label": `Frage der Karte ${i + 1}`, rows: art === "mc" ? 5 : 2, required: true, disabled: !keep, value: frage, onChange: (e) => setCards(cards.map((k, j) => j === i ? { ...k, frage: e.target.value } : k)) })] }), _jsxs("label", { children: ["L\u00F6sung", _jsx("textarea", { "aria-label": `Lösung der Karte ${i + 1}`, rows: 2, required: true, disabled: !keep, value: loesung, onChange: (e) => setCards(cards.map((k, j) => j === i ? { ...k, loesung: e.target.value } : k)) })] }), warum && _jsx("p", { children: _jsx(Text, { text: warum }) })] }, i)))] }), formulas.length > 0 && _jsxs("section", { children: [_jsx("h5", { children: "Formeln" }), formulas.map(({ formel, marke }, i) => (_jsxs("div", { className: "closing-point", children: [_jsx("div", { children: _jsx(Text, { text: formel }) }), _jsx("p", { children: _jsx(Text, { text: proposal.formeln[i].warum }) }), _jsxs("label", { children: ["Einstufung", _jsx("select", { "aria-label": `Einstufung der Formel ${i + 1}`, value: marke, onChange: (e) => setFormulas(formulas.map((f, j) => j === i ? { ...f, marke: e.target.value } : f)), children: Object.entries(MARK_LABELS).map(([wert, titel]) => _jsx("option", { value: wert, children: titel }, wert)) })] })] }, formel)))] }), _jsx("button", { type: "submit", disabled: saving, children: "Abschluss best\u00E4tigen" })] }), error && _jsx("p", { className: "fehler klein", role: "alert", children: error })] }));
}
fuelle("kopf", AufraeumenKnopf, 1);
fuelle("ebene", MindmapEbene);
fuelle("ebene", MerktLoesung);
fuelle("kachel", LoesungSpeichern);
fuelle("inhalt", WasHaengenBlieb);
