import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { faecherUebersicht } from "../api";
import { setzeKontext } from "../feedback/kontext";
import { useNavigation } from "../layout/navigation";
import { Denkfeld } from "../lernen/Denkfeld";
import { Markdown } from "../markdown/Markdown";
import { useLernt } from "../pomodoro/lernt";
import { useVault } from "../vault";
import { nachNote, neueRunde, rundenTaste, waehle, wirkungSatz } from "./ablauf";
import { kartenListe, tauriWiederholenApi, wiederholenFach } from "./api";
import { KartenEditor } from "./KartenEditor";
import { KartenStimmeKnopf, useKartenStimme } from "./KartenStimmeKnopf";
import "../lernen/lernen.css";
import "./wiederholen.css";
const ARTEN = {
    formel: "Formel",
    begriff: "Begriff",
    groessenordnung: "Größenordnung",
    verwechslung: "Verwechslung",
    mc: "Frage",
};
/** The grades the core knows as 1, 2, 3, in the words of the learner. */
const BEWERTUNGEN = [
    { note: 1, name: "Wusste ich nicht", hilfe: "Die Antwort war nicht da oder falsch. Die Karte kommt bald wieder." },
    { note: 2, name: "Mit Mühe", hilfe: "Die Antwort stimmte, aber du musstest lange suchen oder warst unsicher." },
    { note: 3, name: "Sofort gewusst", hilfe: "Die Antwort war gleich da und stimmte." },
];
function istTextfeld(el) {
    return !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && el.type === "text"));
}
function istBedienelement(el) {
    return !!el && (el.tagName === "BUTTON" || el.tagName === "INPUT");
}
/** Everything the back of a card adds to the answer. */
function Zusatz({ karte }) {
    return (_jsxs(_Fragment, { children: [karte.gueltig_wenn && (_jsxs("div", { className: "karte-zusatz", children: [_jsx("span", { className: "etikett", children: "Gilt, wenn" }), _jsx(Markdown, { text: karte.gueltig_wenn })] })), karte.grenzfaelle.length > 0 && (_jsxs("div", { className: "karte-zusatz", children: [_jsx("span", { className: "etikett", children: "Grenzf\u00E4lle" }), _jsx(Markdown, { text: karte.grenzfaelle.map((g) => `- ${g}`).join("\n") })] })), karte.fallen.length > 0 && (_jsxs("div", { className: "karte-zusatz", children: [_jsx("span", { className: "etikett", children: "Fallen" }), _jsx(Markdown, { text: karte.fallen.map((f) => `- ${f}`).join("\n") })] }))] }));
}
/**
 * „Wiederholen“: one card at a time on a quiet full surface. Space turns it over, 1/2/3 rate it,
 * Esc ends the round without penalty. What is due, what counts and how it is scheduled comes
 * from the core; here is only the order of one round.
 */
export function Wiederholen({ api = tauriWiederholenApi }) {
    const { vault } = useVault();
    const { geheZu } = useNavigation();
    const [fachFilter, setFachFilter] = useState(() => wiederholenFach.lies());
    const [faecher, setFaecher] = useState([]);
    const [lage, setLage] = useState({ art: "laedt" });
    const [runde, setRunde] = useState(() => neueRunde([]));
    useLernt(lage.art === "laeuft", runde);
    const [stichworte, setStichworte] = useState("");
    const [weissNicht, setWeissNicht] = useState(false);
    const [gewaehlt, setGewaehlt] = useState([]);
    const [ergebnis, setErgebnis] = useState(null);
    const [fehler, setFehler] = useState(null);
    // The card is open for editing: the keys of the round rest, nothing about the round changes.
    const [bearbeite, setBearbeite] = useState(false);
    const [gespeichert, setGespeichert] = useState(null);
    // "Zum Verbessern": the open sentence (`null` closed) and the card already marked.
    const [grund, setGrund] = useState(null);
    const [vorgemerkt, setVorgemerkt] = useState(null);
    const sitzung = useRef(null);
    // A round by voice (`kartenStimme`) grades cards on its own; after it the day is read again.
    const stimme = useKartenStimme();
    const [neu, setNeu] = useState(0);
    const warAn = useRef(false);
    useEffect(() => {
        if (warAn.current && !stimme.an)
            setNeu((n) => n + 1);
        warAn.current = stimme.an;
    }, [stimme.an]);
    const feld = useRef(null);
    const flaeche = useRef(null);
    // A key held or a second press while the core writes must not rate the next card.
    const beschaeftigt = useRef(false);
    const karte = runde.schlange[0];
    const mehrfach = (karte?.richtig.length ?? 0) > 1;
    const waehleFach = (id) => {
        wiederholenFach.setze(id);
        setFachFilter(id);
    };
    useEffect(() => {
        if (api !== tauriWiederholenApi)
            return;
        let aktiv = true;
        faecherUebersicht().then((u) => aktiv && setFaecher(u.faecher), () => { });
        return () => {
            aktiv = false;
        };
    }, [vault.root, api]);
    useEffect(() => {
        let aktiv = true;
        setLage({ art: "laedt" });
        Promise.all([
            api.heute(),
            fachFilter && api === tauriWiederholenApi ? kartenListe(fachFilter).catch(() => null) : Promise.resolve(null),
        ])
            .then(async ([heute, fachKarten]) => {
            if (!aktiv)
                return;
            const ids = fachKarten ? new Set(fachKarten.map((k) => k.id)) : null;
            const karten = ids ? heute.karten.filter((k) => ids.has(k.id)) : heute.karten;
            if (karten.length === 0) {
                setLage({ art: "leer", heute });
                return;
            }
            const id = await api.starten();
            if (!aktiv) {
                void api.beenden(id).catch(() => { });
                return;
            }
            sitzung.current = id;
            setRunde(neueRunde(karten));
            setLage({ art: "laeuft", heute });
        })
            .catch((e) => aktiv && setLage({ art: "fehler", text: String(e) }));
        return () => {
            aktiv = false;
            // Left with a shortcut in the middle of a round: it still has to end for the time to stop.
            if (sitzung.current)
                void api.beenden(sitzung.current).catch(() => { });
            sitzung.current = null;
        };
    }, [vault.root, api, fachFilter, neu]);
    useEffect(() => {
        if (karte)
            setzeKontext({ schritt: `karte:${karte.id}` });
        setGespeichert(null);
        // After a long answer the next card must not start scrolled down.
        if (flaeche.current)
            flaeche.current.scrollTop = 0;
    }, [karte?.id]);
    useEffect(() => {
        if (runde.phase === "stichworte")
            feld.current?.focus();
    }, [runde.phase, karte?.id]);
    async function beende() {
        const id = sitzung.current;
        sitzung.current = null;
        if (lage.art !== "laeuft" || !id) {
            geheZu("heute");
            return;
        }
        try {
            const wirkung = await api.beenden(id);
            if (wirkung)
                setLage({ art: "fertig", satz: wirkungSatz(wirkung), heute: lage.heute });
            else
                geheZu("heute");
        }
        catch {
            // The reviews are in the log already; only the sentence is missing.
            geheZu("heute");
        }
    }
    /** Runs one write to the core; on failure the card stays and says so. */
    async function schreibend(tu) {
        const id = sitzung.current;
        if (beschaeftigt.current || !id)
            return;
        beschaeftigt.current = true;
        try {
            await tu(id);
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            beschaeftigt.current = false;
        }
    }
    function naechste(note, ersatz) {
        const neu = nachNote(runde, note, ersatz);
        setRunde(neu);
        setStichworte("");
        setWeissNicht(false);
        setGewaehlt([]);
        setErgebnis(null);
        setGrund(null);
        if (neu.schlange.length === 0)
            void beende();
    }
    /** The card as it is now, in its place in the round. The history hangs on the ID, not the text. */
    function ersetzeKarte(neu) {
        if (!neu)
            return;
        setRunde((r) => ({ ...r, schlange: r.schlange.map((k) => (k.id === neu.id ? neu : k)) }));
        // The places of the options may have changed.
        setGewaehlt([]);
    }
    function nachSpeichern(g) {
        ersetzeKarte(g.karte);
        setGespeichert(g);
        setBearbeite(false);
    }
    async function nimmZurueck() {
        if (!karte || !gespeichert)
            return;
        try {
            const g = await api.speichern(karte.id, gespeichert.stand, gespeichert.vorher);
            ersetzeKarte(g.karte);
            setGespeichert(null);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const schliesseEditor = useCallback(() => setBearbeite(false), []);
    function bewerte(note) {
        if (!karte)
            return;
        void schreibend(async (id) => {
            const ersatz = await api.bewerten(id, karte.id, note);
            naechste(note, ersatz ?? null);
        });
    }
    function schlecht() {
        if (!karte)
            return;
        void schreibend(async (id) => {
            await api.schlecht(id, karte.id);
            // Any grade but 1 takes the card out of the round; no review is written for it.
            naechste(3);
        });
    }
    /** Next to the grades, as in the design: a bad card is a verdict on the card, not on him. */
    const schlechtKnopf = (_jsx("button", { className: "verweis", onClick: schlecht, children: "Karte ist schlecht" }));
    function markieren(e) {
        e.preventDefault();
        const satz = grund?.trim();
        if (!karte || !satz)
            return;
        const id = karte.id;
        void schreibend(async (s) => {
            await api.markieren(s, id, satz);
            setGrund(null);
            setVorgemerkt(id);
        });
    }
    /** Beside "Karte ist schlecht": the card stays, his sentence goes to "zum Verbessern". */
    const verbessernKnopf = karte && vorgemerkt === karte.id ? (_jsx("span", { className: "klein gedaempft", role: "status", children: "Unter \u201Ezum Verbessern\u201C vorgemerkt." })) : grund === null ? (_jsx("button", { className: "verweis", onClick: () => setGrund(""), children: "Zum Verbessern" })) : (_jsxs("form", { className: "zeile", onSubmit: markieren, children: [_jsx("input", { type: "text", "aria-label": "Was ist an der Karte schlecht?", placeholder: "Was ist schlecht daran?", value: grund, onChange: (e) => setGrund(e.target.value), autoFocus: true }), _jsx("button", { type: "submit", disabled: !grund.trim(), children: "Merken" })] }));
    function zuDenOptionen(ohneWissen) {
        setWeissNicht(ohneWissen);
        setRunde((r) => ({ ...r, phase: "optionen" }));
    }
    function pruefe() {
        if (!karte || gewaehlt.length === 0)
            return;
        void schreibend(async (id) => {
            const e = await api.mc(id, karte.id, { stichworte, weiss_nicht: weissNicht, gewaehlt });
            setErgebnis(e);
            setRunde((r) => ({ ...r, phase: "ergebnis" }));
        });
    }
    function weiter() {
        if (runde.phase === "frage")
            setRunde((r) => ({ ...r, phase: "antwort" }));
        else if (runde.phase === "optionen")
            pruefe();
        else if (runde.phase === "ergebnis" && ergebnis)
            naechste(ergebnis.note);
    }
    // The handler is registered once; it reads the latest state through this ref.
    const aktion = useRef({ beende, bewerte, weiter, zuDenOptionen, setBearbeite, waehleNr: (_) => { } });
    aktion.current = {
        beende,
        bewerte,
        weiter,
        zuDenOptionen,
        setBearbeite,
        waehleNr: (nr) => {
            const o = karte?.optionen[nr];
            if (o)
                setGewaehlt((g) => waehle(g, o.index, mehrfach));
        },
    };
    const phase = useRef(runde.phase);
    phase.current = runde.phase;
    const laeuft = lage.art === "laeuft" && !bearbeite;
    useEffect(() => {
        if (!laeuft)
            return;
        function onKey(e) {
            if (e.defaultPrevented)
                return;
            const aktiv = document.activeElement;
            const taste = rundenTaste(e, {
                phase: phase.current,
                imTextfeld: istTextfeld(aktiv),
                aufBedienelement: istBedienelement(aktiv),
            });
            if (!taste)
                return;
            e.preventDefault();
            const a = aktion.current;
            if (taste.art === "ende")
                void a.beende();
            else if (taste.art === "weiter")
                a.weiter();
            else if (taste.art === "note")
                a.bewerte(taste.note);
            else if (taste.art === "option")
                a.waehleNr(taste.nr);
            else if (taste.art === "bearbeiten")
                a.setBearbeite(true);
            else
                a.zuDenOptionen(true);
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [laeuft]);
    const fertig = lage.art === "fertig";
    useEffect(() => {
        if (!fertig)
            return;
        function onKey(e) {
            if (e.key !== "Escape" || e.defaultPrevented)
                return;
            e.preventDefault();
            geheZu("heute");
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [fertig, geheZu]);
    const filterLeiste = faecher.length > 0 && (_jsxs("div", { className: "wiederholen-filter", role: "group", "aria-label": "Cortex w\u00E4hlen", children: [_jsx("button", { type: "button", "aria-pressed": fachFilter === null, onClick: () => waehleFach(null), children: "Alle" }), faecher.map((f) => (_jsx("button", { type: "button", "aria-pressed": fachFilter === f.id, onClick: () => waehleFach(f.id), children: f.kurz ?? f.titel }, f.id))), api === tauriWiederholenApi && _jsx(KartenStimmeKnopf, {})] }));
    // A round by voice runs on its own cards: the page waits and reads the day again when it is over.
    if (stimme.an) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Wiederholen" }), filterLeiste] }));
    }
    if (lage.art === "laedt") {
        return (_jsxs("section", { className: "ansicht", children: [filterLeiste, _jsx("p", { className: "gedaempft", children: "Die Karten werden gelesen \u2026" })] }));
    }
    if (lage.art === "fehler") {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Wiederholen" }), filterLeiste, _jsxs("p", { className: "fehler", children: ["Die Karten konnten nicht gelesen werden: ", lage.text] })] }));
    }
    if (lage.art === "leer") {
        const fachName = faecher.find((f) => f.id === fachFilter);
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Wiederholen" }), filterLeiste, _jsx("p", { className: "gedaempft wiederholen-leer", children: fachFilter
                        ? `In ${fachName?.kurz ?? fachName?.titel ?? "diesem Cortex"} ist heute nichts fällig.`
                        : "Heute ist nichts dran." }), lage.heute.wartet_auf_stufe && (_jsx("p", { className: "gedaempft klein", "data-testid": "wartet-auf-stufe", children: "Manche Karten haben noch kein bekanntes Thema und kommen darum nicht dran." })), lage.heute.neue_pausiert && (_jsx("p", { className: "gedaempft klein", children: "F\u00FCr heute reicht\u2019s, neue Karten warten bis morgen." })), _jsxs("div", { className: "wiederholen-knoepfe", children: [fachFilter && (_jsx("button", { type: "button", className: "primaer", onClick: () => waehleFach(null), children: "Alle Cortexe anzeigen" })), _jsx("button", { onClick: () => geheZu("heute"), children: "Zu Heute" })] })] }));
    }
    if (lage.art === "fertig") {
        return (_jsx("section", { className: "wiederholen", "aria-label": "Wiederholen", children: _jsxs("div", { className: "wiederholen-innen", children: [_jsx("p", { className: "karte-frage", "data-testid": "wirkung", children: lage.satz }), lage.heute.rueckstand && (_jsx("p", { className: "gedaempft klein", children: "Der Rest verteilt sich auf die n\u00E4chsten Tage." })), _jsx("div", { className: "wiederholen-knoepfe", children: _jsx("button", { className: "primaer", autoFocus: true, onClick: () => geheZu("heute"), children: "Zu Heute" }) })] }) }));
    }
    if (!karte)
        return null;
    const rueckseite = runde.phase === "antwort" || runde.phase === "ergebnis";
    const zeigeOptionen = runde.phase === "optionen" || runde.phase === "ergebnis";
    const istErgebnis = runde.phase === "ergebnis";
    return (_jsx("section", { className: "wiederholen", "aria-label": "Wiederholen", ref: flaeche, children: _jsxs("div", { className: "wiederholen-innen", children: [filterLeiste, _jsxs("header", { className: "wiederholen-kopf", children: [_jsxs("span", { className: "etikett", children: [karte.thema_titel ? `${karte.thema_titel} · ` : "", ARTEN[karte.art], karte.luecke ? " · Lückentext" : ""] }), !bearbeite && (_jsxs("span", { className: "wiederholen-kopf-knoepfe", children: [_jsxs("button", { className: "verweis klein", onClick: () => setBearbeite(true), children: ["Bearbeiten ", _jsx("kbd", { children: "E" })] }), _jsxs("button", { className: "verweis klein", onClick: () => void beende(), children: ["Beenden ", _jsx("kbd", { children: "Esc" })] })] }))] }), bearbeite && (_jsx(KartenEditor, { api: api, karte: karte.id, onGespeichert: nachSpeichern, onSchliessen: schliesseEditor })), gespeichert && !bearbeite && (_jsxs("p", { className: "karte-gespeichert klein", role: "status", "data-testid": "karte-gespeichert", children: [_jsx("span", { children: "Gespeichert. Der Lernstand bleibt." }), _jsx("button", { className: "verweis", onClick: () => void nimmZurueck(), children: "R\u00FCckg\u00E4ngig" })] })), !bearbeite && (_jsxs(_Fragment, { children: [_jsx("div", { className: "karte-frage", "data-testid": "frage", children: _jsx(Markdown, { text: karte.frage }) }), karte.luecke && (_jsx("div", { className: "karte-frage", "data-testid": "luecke", children: _jsx(Markdown, { text: karte.luecke }) })), !zeigeOptionen && karte.auftrag && _jsx("p", { className: "gedaempft", children: karte.auftrag }), karte.ohne_optionen && runde.phase === "frage" && (_jsx("p", { className: "gedaempft klein", "data-testid": "ohne-optionen", children: "Diesmal ohne Optionen, aus dem Kopf." })), runde.phase === "frage" && (_jsx("div", { className: "wiederholen-knoepfe", children: _jsxs("button", { className: "primaer", onClick: weiter, children: ["Antwort zeigen ", _jsx("kbd", { children: "Leertaste" })] }) })), runde.phase === "stichworte" && (_jsxs(_Fragment, { children: [_jsx(Denkfeld, { titel: "Deine Stichworte, ein Satz reicht", wert: stichworte, onWert: setStichworte, onAbschicken: () => stichworte.trim() && zuDenOptionen(false), feldRef: feld, knopf: "Zu den Optionen" }), _jsx("div", { className: "wiederholen-knoepfe", children: _jsxs("button", { onClick: () => zuDenOptionen(true), children: ["Wei\u00DF ich nicht ", _jsx("kbd", { children: "Alt+W" })] }) })] })), zeigeOptionen && (_jsxs(_Fragment, { children: [stichworte.trim() && _jsxs("p", { className: "gedaempft klein", children: ["Deine Stichworte: ", stichworte.trim()] }), mehrfach && runde.phase === "optionen" && _jsx("p", { className: "gedaempft klein", children: "Mehrere sind richtig." }), _jsx("ol", { className: "karte-optionen", children: karte.optionen.map((o, i) => {
                                        const gewaehlte = gewaehlt.includes(o.index);
                                        const richtig = karte.richtig.includes(o.index);
                                        const klasse = `karte-option${istErgebnis ? (richtig ? " richtig" : gewaehlte ? " falsch" : "") : ""}`;
                                        return (_jsxs("li", { children: [_jsxs("button", { className: klasse, "aria-pressed": gewaehlte, disabled: istErgebnis, onClick: () => setGewaehlt((g) => waehle(g, o.index, mehrfach)), children: [istErgebnis && (richtig || gewaehlte) && (_jsx("span", { className: "karte-option-symbol", "aria-hidden": "true", children: richtig ? "✓" : "✗" })), _jsx("kbd", { children: i + 1 }), _jsx(Markdown, { text: o.text })] }), istErgebnis && (richtig || gewaehlte) && (_jsx("span", { className: richtig ? "status status-geloest" : "status status-fehler", children: richtig ? (gewaehlte ? "richtig" : "richtig, nicht gewählt") : "falsch gewählt" }))] }, o.index));
                                    }) })] })), runde.phase === "optionen" && (_jsx("div", { className: "wiederholen-knoepfe", children: _jsxs("button", { className: "primaer", disabled: gewaehlt.length === 0, onClick: pruefe, children: ["Pr\u00FCfen ", _jsx("kbd", { children: "Leertaste" })] }) })), rueckseite && (_jsxs("div", { className: "karte-rueckseite", children: [karte.antwort && _jsx(Markdown, { text: karte.antwort }), _jsx(Zusatz, { karte: karte }), karte.quelle && _jsxs("p", { className: "gedaempft klein", children: ["Quelle: ", karte.quelle] })] })), runde.phase === "antwort" && (_jsxs("div", { className: "wiederholen-knoepfe wiederholen-haftend", children: [_jsx("div", { className: "wiederholen-knoepfe", role: "group", "aria-label": "Wie gut sa\u00DF die Antwort?", children: BEWERTUNGEN.map((b) => (_jsxs("button", { className: b.note === 3 ? "primaer" : undefined, title: b.hilfe, onClick: () => bewerte(b.note), children: [b.name, " ", _jsx("kbd", { children: b.note })] }, b.note))) }), schlechtKnopf, verbessernKnopf] })), runde.phase === "ergebnis" && (_jsxs("div", { className: "wiederholen-knoepfe wiederholen-haftend", children: [_jsxs("button", { className: "primaer", onClick: weiter, children: ["Weiter ", _jsx("kbd", { children: "Leertaste" })] }), schlechtKnopf, verbessernKnopf] }))] })), fehler && _jsxs("p", { className: "fehler klein", children: ["Nicht gespeichert: ", fehler] })] }) }));
}
