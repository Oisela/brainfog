import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { notizVorschlaege, notizVorschlaegeAnnehmen, notizVorschlagAblehnen, notizVorschlagAntworten, notizVorschlagZuruecknehmen, } from "../api";
import { Formeltext } from "../markdown/Formeltext";
import "./vorschlaege.css";
/** After typing: anchors may have gone, the list says so once the hand pauses. */
const NEU_LADEN_MS = 800;
/**
 * New suggestions from claude.ai arrive while the page is open: looked for at the pace the page
 * looks for changes of the note file (`AUSSEN_MS` in Seite.tsx), and on coming back to the window.
 * Reading the log is cheap; an unchanged answer changes nothing on screen.
 */
export const ABFRAGE_MS = 2000;
const SORTE = {
    korrektur: "Korrektur",
    stil: "Stil",
    inhalt: "Inhalt",
    frage: "Frage",
};
/** Who wrote: the learner is "Du", the tutor of the app "Tutor", the bridge names its client if it said one. */
export function wer(von, client = null) {
    if (von === "nutzer")
        return "Du";
    if (von === "tutor")
        return "Tutor";
    if (von === "mcp")
        return client ? `KI (${client})` : "KI über MCP";
    return von;
}
function etikett(e) {
    const art = e.art === "vorschlag" ? (SORTE[e.sorte ?? ""] ?? "Vorschlag") : "Kommentar";
    return `${art} · ${wer(e.von, e.client)}`;
}
/** The open entries with a place, as the editor marks them. */
export function markierungen(liste) {
    return liste.eintraege.flatMap((e) => e.status === "offen" && e.stelle
        ? [
            {
                id: e.id,
                art: e.art,
                von: e.stelle.von,
                bis: e.stelle.bis,
                ersatz: e.ersatz,
                text: e.text,
                titel: etikett(e),
            },
        ]
        : []);
}
const STATUS_WORT = {
    angenommen: ["angenommen", "status-geloest"],
    abgelehnt: ["abgelehnt", "status-fehler"],
    erledigt: ["erledigt", "status-geloest"],
    veraltet: ["veraltet", "status-offen"],
    offen: ["offen", "status-laeuft"],
};
/**
 * Suggestions and comments of an AI on this note: a counter beside the page and, opened, the
 * list with its reasons. Nothing here writes the note; taking one changes the editor's text,
 * and the page saves it as always.
 */
export function Vorschlaege({ notiz, steuerung }) {
    const [liste, setListe] = useState(null);
    const [offen, setOffen] = useState(false);
    const [fehler, setFehler] = useState(null);
    const [meldung, setMeldung] = useState(null);
    const [zuletzt, setZuletzt] = useState(null);
    const [antwortFuer, setAntwortFuer] = useState(null);
    const [antwort, setAntwort] = useState("");
    const [arbeitet, setArbeitet] = useState(false);
    const lebt = useRef(true);
    // Only the newest question counts: a slow older answer must not undo a newer one.
    const frage = useRef(0);
    // What is on screen: the answer and the text its marks were placed in. Any change of the
    // editor forgets it, so that a new editor gets its marks again.
    const gezeigt = useRef(null);
    const laden = useCallback(async () => {
        const s = steuerung.schnappschuss();
        // No editor yet (still loading) or any more: nothing to place the marks in.
        if (!s)
            return;
        const nr = ++frage.current;
        try {
            const l = await notizVorschlaege(notiz, s.text);
            if (!lebt.current || nr !== frage.current)
                return;
            // The same answer for the same text: marks and list stand, nothing flickers every tick.
            const roh = JSON.stringify(l);
            const g = gezeigt.current;
            if (g && g.liste === roh && g.text === s.text)
                return;
            // An error of the last action stays until the next one: it says what did not happen.
            setListe(l);
            steuerung.zeige(markierungen(l), s);
            gezeigt.current = { liste: roh, text: s.text };
        }
        catch (e) {
            if (lebt.current && nr === frage.current)
                setFehler(String(e));
        }
    }, [notiz, steuerung]);
    useEffect(() => {
        lebt.current = true;
        let uhr;
        gezeigt.current = null;
        const weg = steuerung.beiAenderung(() => {
            gezeigt.current = null;
            clearTimeout(uhr);
            uhr = setTimeout(() => void laden(), NEU_LADEN_MS);
        });
        const abfrage = setInterval(() => {
            if (document.visibilityState === "visible")
                void laden();
        }, ABFRAGE_MS);
        const zurueck = () => void laden();
        window.addEventListener("focus", zurueck);
        void laden();
        return () => {
            lebt.current = false;
            weg();
            clearTimeout(uhr);
            clearInterval(abfrage);
            window.removeEventListener("focus", zurueck);
        };
    }, [laden, steuerung]);
    async function tu(f) {
        setArbeitet(true);
        setFehler(null);
        try {
            await f();
        }
        catch (e) {
            if (lebt.current)
                setFehler(String(e));
        }
        finally {
            if (lebt.current)
                setArbeitet(false);
            await laden();
        }
    }
    /** `ids` empty: all open suggestions. */
    function annehmen(ids) {
        return tu(async () => {
            setMeldung(null);
            const s = steuerung.schnappschuss();
            if (!s)
                throw "Der Text ist gerade nicht offen. Öffne die Notiz zum Schreiben.";
            const a = await notizVorschlaegeAnnehmen(notiz, ids, s.text);
            const genommen = a.ersetzungen.map((e) => e.id);
            const rueckweg = steuerung.anwenden(a.ersetzungen, s);
            if (genommen.length > 0 && !rueckweg) {
                // The editor went away meanwhile: the text did not change, so the decision must not stay.
                await Promise.all(genommen.map((id) => notizVorschlagZuruecknehmen(notiz, id)));
                throw "Der Text hat sich zu stark geändert. Bitte noch einmal annehmen.";
            }
            const teile = [];
            if (genommen.length === 1)
                teile.push("Angenommen.");
            else if (genommen.length > 1)
                teile.push(`${genommen.length} angenommen.`);
            for (const u of a.uebersprungen)
                teile.push(u.grund);
            setMeldung(teile.join(" "));
            setZuletzt(rueckweg ? { ids: genommen, rueckweg } : null);
        });
    }
    function rueckgaengig() {
        const z = zuletzt;
        if (!z)
            return;
        return tu(async () => {
            setZuletzt(null);
            if (!steuerung.zuruecknehmen(z.rueckweg))
                throw "Der alte Text lässt sich nicht mehr einsetzen, Strg+Z geht noch.";
            await Promise.all(z.ids.map((id) => notizVorschlagZuruecknehmen(notiz, id)));
            setMeldung("Zurückgenommen.");
        });
    }
    function ablehnen(id) {
        return tu(() => notizVorschlagAblehnen(notiz, id));
    }
    function wiederOeffnen(id) {
        return tu(() => notizVorschlagZuruecknehmen(notiz, id));
    }
    function antwortSenden(e, id) {
        e.preventDefault();
        const text = antwort.trim();
        if (!text)
            return;
        return tu(async () => {
            await notizVorschlagAntworten(notiz, id, text);
            setAntwort("");
            setAntwortFuer(null);
        });
    }
    // The tooltip in the editor acts through the same functions as the list.
    function antworten(id) {
        setOffen(true);
        setAntwortFuer(id);
    }
    const aktionen = useRef({ annehmen, ablehnen, antworten });
    aktionen.current = { annehmen, ablehnen, antworten };
    useEffect(() => {
        steuerung.setzeAktionen({
            annehmen: (id) => void aktionen.current.annehmen([id]),
            ablehnen: (id) => void aktionen.current.ablehnen(id),
            antworten: (id) => aktionen.current.antworten(id),
        });
        return () => steuerung.setzeAktionen(null);
    }, [steuerung]);
    if (!liste || liste.eintraege.length === 0)
        return null;
    const offene = liste.eintraege.filter((e) => e.status === "offen");
    const veraltete = liste.eintraege.filter((e) => e.status === "veraltet");
    const entschieden = liste.eintraege.filter((e) => e.status !== "offen" && e.status !== "veraltet");
    const offeneVorschlaege = offene.filter((e) => e.art === "vorschlag");
    function zeile(e) {
        const [wort, klasse] = STATUS_WORT[e.status] ?? ["", ""];
        const istOffen = e.status === "offen";
        return (_jsxs("li", { className: "vorschlag-eintrag", "data-art": e.art, "data-testid": "vorschlag-eintrag", children: [_jsxs("p", { className: "klein gedaempft vorschlag-etikett", children: [_jsx("span", { children: etikett(e) }), e.stelle && _jsxs("span", { children: ["Zeile ", e.stelle.zeile] }), !istOffen && _jsx("span", { className: `status ${klasse}`, children: wort })] }), e.art === "vorschlag" && e.anker && (_jsxs("button", { type: "button", className: "vorschlag-diff", onClick: () => steuerung.waehle(e.id), disabled: !e.stelle, children: [_jsx("del", { children: _jsx(Formeltext, { text: e.anker.text }) }), " ", _jsx("ins", { children: e.ersatz ? _jsx(Formeltext, { text: e.ersatz }) : "(löschen)" })] })), e.art === "kommentar" && e.anker && (_jsxs("button", { type: "button", className: "vorschlag-diff", onClick: () => steuerung.waehle(e.id), disabled: !e.stelle, children: ["\u201E", _jsx(Formeltext, { text: e.anker.text }), "\u201C"] })), _jsx("p", { className: "vorschlag-text", children: _jsx(Formeltext, { text: e.text }) }), e.antworten.map((a, i) => (_jsxs("p", { className: "klein vorschlag-antwort", children: [_jsxs("strong", { children: [wer(a.von), ":"] }), " ", _jsx(Formeltext, { text: a.text })] }, i))), _jsxs("div", { className: "vorschlag-knoepfe", children: [istOffen && e.art === "vorschlag" && (_jsx("button", { type: "button", disabled: arbeitet, onClick: () => void annehmen([e.id]), children: "Annehmen" })), (istOffen || e.status === "veraltet") && (_jsx("button", { type: "button", disabled: arbeitet, onClick: () => void ablehnen(e.id), children: e.art === "vorschlag" ? "Ablehnen" : "Erledigt" })), !istOffen && e.status !== "veraltet" && (_jsx("button", { type: "button", disabled: arbeitet, onClick: () => void wiederOeffnen(e.id), children: "Wieder \u00F6ffnen" })), _jsx("button", { type: "button", onClick: () => setAntwortFuer(antwortFuer === e.id ? null : e.id), children: "Antworten" })] }), antwortFuer === e.id && (_jsxs("form", { className: "vorschlag-antwort-form", onSubmit: (ev) => void antwortSenden(ev, e.id), children: [_jsx("textarea", { "aria-label": "Antwort", "data-testid": "vorschlag-antwort", rows: 2, value: antwort, autoFocus: true, onChange: (ev) => setAntwort(ev.target.value) }), _jsx("button", { type: "submit", disabled: arbeitet || !antwort.trim(), children: "Senden" })] }))] }, e.id));
    }
    return (_jsxs("div", { className: "vorschlaege", children: [_jsxs("button", { type: "button", className: "vorschlaege-knopf", "aria-expanded": offen, "data-testid": "vorschlaege-knopf", onClick: () => setOffen(!offen), children: ["Vorschl\u00E4ge", liste.offen > 0 && (_jsx("span", { className: "vorschlaege-zahl", "data-testid": "vorschlaege-zahl", children: liste.offen }))] }), offen && (_jsxs("aside", { className: "vorschlaege-panel", "aria-label": "Vorschl\u00E4ge zur Notiz", "data-testid": "vorschlaege-panel", children: [_jsxs("div", { className: "vorschlaege-kopf", children: [_jsx("h2", { children: "Vorschl\u00E4ge" }), offeneVorschlaege.length > 1 && (_jsx("button", { type: "button", className: "primaer", disabled: arbeitet, onClick: () => void annehmen([]), children: "Alle annehmen" })), _jsx("button", { type: "button", "aria-label": "Vorschl\u00E4ge schlie\u00DFen", onClick: () => setOffen(false), children: "Schlie\u00DFen" })] }), meldung && (_jsxs("p", { className: "klein", role: "status", "data-testid": "vorschlaege-meldung", children: [meldung, " ", zuletzt && (_jsx("button", { type: "button", className: "verweis", onClick: () => void rueckgaengig(), children: "R\u00FCckg\u00E4ngig" }))] })), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), offene.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Nichts offen." })) : (_jsx("ul", { className: "vorschlaege-liste", children: offene.map(zeile) })), veraltete.length > 0 && (_jsxs("details", { children: [_jsxs("summary", { className: "klein", children: ["Passen nicht mehr (", veraltete.length, ")"] }), _jsx("p", { className: "klein gedaempft", children: "Der Originaltext steht nicht mehr genau einmal in der Notiz." }), _jsx("ul", { className: "vorschlaege-liste", children: veraltete.map(zeile) })] })), entschieden.length > 0 && (_jsxs("details", { children: [_jsxs("summary", { className: "klein", children: ["Entschieden (", entschieden.length, ")"] }), _jsx("ul", { className: "vorschlaege-liste", children: entschieden.map(zeile) })] }))] }))] }));
}
