import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { lektionApi } from "./lektion";
import { alleDateien, art, geplant, name, Schritt, useVorbereiten, Wahl } from "./LektionFenster";
import { KettenZeichen } from "./KettenZeichen";
import { uebungApi } from "./uebung";
import { ketteApi, ketteStore, OHNE_BRETT } from "./uebung-kette";
import { Dialog } from "../design/Dialog";
import "./lektion.css";
import "./uebung-kette.css";
const SEITEN = ["Blatt", "Aufgaben", "Start"];
const WELCHE = [
    ["alle", "Alle"],
    ["diese", "Nur einzelne"],
];
const DAVOR = [
    ["nein", "Gleich rechnen"],
    ["ja", "Erst die Theorie"],
];
const RECHNEN = [
    ["ja", "Ich rechne selbst"],
    ["nein", "Nur den Weg zeigen"],
];
/** What the two kinds of exercise are, in a line under the head. */
const ERKLAERT = {
    blatt: "Du rechnest die Aufgaben eines Blatts, der Tutor begleitet dich.",
    kette: "Ohne Blatt: zu einem Thema erst die Formel, dann der Ansatz, dann eine neue Aufgabe.",
};
const anzahl = (n) => (n === 1 ? "1 Aufgabe" : `${n} Aufgaben`);
/** "1, 3" or "1 und 3" → [1, 3]: the numbers of the tasks on the sheet. */
export const nummern = (text) => [...new Set((text.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0))];
/**
 * The window "Übung starten" (0.7, A7; entwuerfe/v0.7/ablaeufe, "Übung"): pages Blatt, Aufgaben,
 * Start, like the lesson's window. Los reads the sheet and plans tasks and parts (K6) until
 * "Bereit"; Go makes the new whiteboard, its dots big a task, small a part, and starts the first.
 */
export function UebungFenster({ wo, brett = null, schluessel }) {
    const [modus, setModus] = useState("blatt");
    const [kettenThemen, setKettenThemen] = useState(null);
    const [kettenThema, setKettenThema] = useState(null);
    const [startetKette, setStartetKette] = useState(false);
    // A run brought back by the header (VH1) opens on its last page.
    const [seite, setSeite] = useState(wo.wieder ? 2 : 0);
    const [cortex, setCortex] = useState(wo.cortex ?? null);
    const [liste, setListe] = useState(null);
    const [blatt, setBlatt] = useState(null);
    const [suche, setSuche] = useState("");
    const [welche, setWelche] = useState("alle");
    const [diese, setDiese] = useState("");
    const [theorie, setTheorie] = useState(false);
    const [selbst, setSelbst] = useState(true);
    const { lauf, setLauf, fehler, setFehler, zu, ablegen, klein, abbrechen, los, go, zeilen, gemerkt, setGemerkt } = useVorbereiten(uebungApi, "Übung", wo.wieder, schluessel);
    useEffect(() => {
        let aus = false;
        (async () => {
            const a = await lektionApi.start(wo);
            const dateien = a.quellen.length ? a.quellen : await alleDateien();
            if (aus)
                return;
            setCortex(a.cortex);
            setListe(dateien);
            // Started at a sheet, that one; the lesson would tick every source of the Cortex, a sheet is one.
            setBlatt(wo.datei ?? null);
        })().catch((e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [wo.datei, wo.cortex]);
    useEffect(() => {
        if (modus !== "kette")
            return;
        let aus = false;
        ketteApi
            .themen(cortex)
            .then((t) => {
            if (aus)
                return;
            setKettenThemen(t);
            setKettenThema((alt) => (alt && t.some((x) => x.thema === alt) ? alt : (t[0]?.thema ?? null)));
        })
            .catch((e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [modus, cortex]);
    async function starteKette() {
        if (!kettenThema || startetKette)
            return;
        setStartetKette(true);
        setFehler(null);
        try {
            await ketteStore.starte(kettenThema, brett);
            zu();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setStartetKette(false);
        }
    }
    const anfrage = suche.trim().toLowerCase();
    const sichtbar = useMemo(() => (liste ?? []).filter((q) => !anfrage || q.pfad.toLowerCase().includes(anfrage)), [liste, anfrage]);
    const aufgaben = welche === "diese" ? nummern(diese) : [];
    const wunsch = blatt ? { cortex, blatt, aufgaben, theorie_zuerst: theorie, selbst } : null;
    const blattName = liste?.find((q) => q.datei === blatt);
    const fehlt = !wunsch || (welche === "diese" && !aufgaben.length);
    const liest = lauf?.art === "liest" || lauf?.art === "go";
    const gehe = (i) => {
        setSeite(i);
        if (i < 2) {
            setLauf(null);
            setGemerkt(undefined);
        }
    };
    // A run brought back keeps his wish of then (VH1).
    const wunschLos = gemerkt ?? wunsch;
    const haupt = seite < 2
        ? { text: "Weiter", aus: seite === 0 ? !wunsch : fehlt, tu: () => gehe(seite + 1) }
        : lauf?.art === "bereit"
            ? { text: "Go", aus: false, tu: () => void go(wunschLos, lauf.v) }
            : { text: "Los", aus: liest || (fehlt && !gemerkt), tu: () => void los(wunschLos) };
    const zusammen = [
        blattName ? name(blattName.pfad) : "",
        aufgaben.length ? `Aufgabe ${aufgaben.join(", ")}` : "alle Aufgaben",
        DAVOR[theorie ? 1 : 0][1],
        RECHNEN[selbst ? 0 : 1][1],
    ]
        .filter(Boolean)
        .join(" · ");
    // Go keeps the lines of the preparation in sight; its own line runs below them.
    const bereit = useRef(null);
    if (lauf?.art === "bereit")
        bereit.current = lauf.v;
    else if (lauf?.art !== "go")
        bereit.current = null;
    const v = lauf?.art === "bereit" ? lauf.v : null;
    const fertig = bereit.current;
    const gefunden = lauf?.art === "liest" ? geplant(lauf.text) : 0;
    const teile = fertig?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;
    return (_jsxs(Dialog, { className: "lektion-fenster", label: "\u00DCbung starten", onSchliessen: ablegen, versteckt: klein, portal: true, children: [_jsxs("header", { className: "lektion-kopf", children: [_jsx("h2", { children: "\u00DCbung starten" }), _jsxs("div", { className: "auswahl uebung-modus", role: "group", "aria-label": "Art der \u00DCbung", children: [_jsx("button", { type: "button", "aria-pressed": modus === "blatt", disabled: liest || startetKette, onClick: () => setModus("blatt"), children: "Blatt rechnen" }), _jsx("button", { type: "button", "aria-pressed": modus === "kette", disabled: liest || startetKette, onClick: () => setModus("kette"), children: "Thema mit Karten" })] }), _jsx("button", { type: "button", className: "mit-symbol", "aria-label": "Schlie\u00DFen", onClick: ablegen, children: "\u00D7" })] }), _jsx("p", { className: "lektion-erklaert", children: ERKLAERT[modus] }), modus === "kette" ? (_jsxs(_Fragment, { children: [_jsx("div", { className: "lektion-rumpf", children: _jsxs("div", { className: "lektion-seite", children: [_jsx("p", { className: "lektion-titel", children: "Deine Themen auf \u201Emuss ich wirklich k\u00F6nnen\u201C" }), kettenThemen === null && !fehler && _jsx("p", { className: "gedaempft", children: "Themen werden geladen \u2026" }), kettenThemen !== null && kettenThemen.length === 0 && (_jsx("p", { className: "gedaempft", children: "Kein Thema steht auf \u201Emuss ich wirklich k\u00F6nnen\u201C." })), _jsx("ul", { className: "lektion-quellen", children: (kettenThemen ?? []).map((t) => (_jsx("li", { children: _jsxs("label", { className: kettenThema === t.thema ? "kette-thema-zeile gewaehlt" : "kette-thema-zeile", children: [_jsx("input", { type: "radio", name: "KettenThema", checked: kettenThema === t.thema, onChange: () => setKettenThema(t.thema) }), _jsxs("span", { className: "kette-thema-name", children: [t.titel, _jsxs("small", { children: [t.fach, " \u00B7 ", t.offen === 0 ? "alles geschafft" : `${t.offen} fällig`] })] }), _jsx(KettenZeichen, { stand: t.stand })] }) }, t.thema))) }), !brett && _jsx("p", { className: "gedaempft", children: OHNE_BRETT }), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler }))] }) }), _jsxs("footer", { className: "lektion-fuss", children: [_jsx("button", { type: "button", onClick: zu, children: "Abbrechen" }), _jsx("button", { type: "button", className: "primaer", disabled: !kettenThema || !brett || startetKette, onClick: () => void starteKette(), children: "Runde starten" })] })] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: "lektion-rumpf", children: [_jsx("ol", { className: "lektion-schiene", "aria-label": "Seiten", children: SEITEN.map((t, i) => (_jsx("li", { "aria-current": i === seite ? "step" : undefined, children: _jsxs("button", { type: "button", disabled: liest || (i > 0 && !wunsch) || (i > 1 && fehlt), onClick: () => gehe(i), children: [i + 1, "\u00A0 ", t] }) }, t))) }), _jsxs("div", { className: "lektion-seite", children: [seite === 0 && (_jsxs(_Fragment, { children: [_jsx("input", { type: "search", className: "lektion-suche", placeholder: "\u2315  Blatt suchen", "aria-label": "Blatt suchen", autoFocus: true, value: suche, onChange: (e) => setSuche(e.target.value) }), _jsx("p", { className: "lektion-titel", children: cortex ? `In diesem Cortex: ${cortex}` : "Deine Dateien" }), liste === null && !fehler && _jsx("p", { className: "gedaempft", children: "Bl\u00E4tter werden gesucht \u2026" }), liste !== null && sichtbar.length === 0 && _jsx("p", { className: "gedaempft", children: anfrage ? "Keine passende Datei." : "Kein Blatt gefunden." }), _jsx("ul", { className: "lektion-quellen", children: sichtbar.map((q) => (_jsx("li", { children: _jsxs("label", { className: blatt === q.datei ? "lektion-quelle gewaehlt" : "lektion-quelle", children: [_jsx("input", { type: "radio", name: "Blatt", checked: blatt === q.datei, onChange: () => setBlatt(q.datei) }), _jsx("span", { title: q.pfad, children: name(q.pfad) }), _jsx("small", { children: art(q.pfad) })] }) }, q.datei))) })] })), seite === 1 && (_jsxs(_Fragment, { children: [_jsx(Wahl, { titel: "Welche Aufgaben?", werte: WELCHE, wert: welche, onWahl: setWelche }), welche === "diese" && (_jsx("input", { type: "text", "aria-label": "Nummern der Aufgaben", autoFocus: true, value: diese, placeholder: "1, 3", onChange: (e) => setDiese(e.target.value) })), _jsx(Wahl, { titel: "Womit anfangen?", werte: DAVOR, wert: theorie ? "ja" : "nein", onWahl: (w) => setTheorie(w === "ja") }), _jsx(Wahl, { titel: "Wer rechnet?", werte: RECHNEN, wert: selbst ? "ja" : "nein", onWahl: (w) => setSelbst(w === "ja") })] })), seite === 2 && (_jsxs(_Fragment, { children: [_jsx("p", { children: zusammen }), lauf && (_jsxs("ol", { className: "lektion-schritte", role: "status", "aria-label": "Vorbereiten", children: [zeilen.length > 0 &&
                                                        zeilen
                                                            .filter((z) => z.stand !== "offen")
                                                            .map((z) => z.stand === "fertig" ? (_jsx(Schritt, { fertig: true, children: z.text }, z.schritt)) : (_jsx(Schritt, { children: gefunden && z.schritt === "planen" ? `${z.text}: ${anzahl(gefunden)} gefunden …` : `${z.text} …` }, z.schritt))), !zeilen.length &&
                                                        (fertig?.gelesen ?? (lauf.art === "liest" ? lauf.gelesen : [])).map((g) => (_jsx(Schritt, { fertig: true, children: g }, g))), lauf.art === "liest" && !zeilen.length && (_jsx(Schritt, { children: lauf.aktion
                                                            ? `${lauf.aktion} …`
                                                            : gefunden
                                                                ? `${anzahl(gefunden)} gefunden, er plant weiter …`
                                                                : lauf.gelesen.length
                                                                    ? "Aufgaben werden gesucht …"
                                                                    : "Das Blatt wird gelesen …" })), fertig && (_jsxs(Schritt, { fertig: true, children: ["\u201E", fertig.plan.titel, "\u201C geplant: ", anzahl(fertig.plan.schritte.length), teile ? `, ${teile} Teilaufgaben` : ""] })), v && (_jsx(Schritt, { fertig: true, children: _jsx("b", { className: "lektion-bereit", children: "Bereit." }) })), lauf.art === "go" && _jsx(Schritt, { children: "Das Whiteboard wird angelegt \u2026" })] })), lauf?.art === "liest" && (_jsx("p", { className: "lektion-weiter", children: "Du kannst das Fenster schlie\u00DFen, er arbeitet weiter. Oben in der Leiste holst du es zur\u00FCck." }))] })), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler }))] })] }), _jsxs("footer", { className: "lektion-fuss", children: [lauf && (_jsx("button", { type: "button", className: "lektion-abbrechen", disabled: lauf.art === "go", onClick: lauf.art === "liest" ? abbrechen : zu, children: "Abbrechen" })), _jsx("button", { type: "button", disabled: seite === 0 || liest, onClick: () => gehe(seite - 1), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", disabled: haupt.aus, onClick: haupt.tu, children: haupt.text })] })] }))] }));
}
