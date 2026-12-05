import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import { Abbildung } from "../bild/Abbildung";
import { wenigerBewegung } from "../einstellungen/darstellung";
import { Markdown } from "../markdown/Markdown";
import { meldeSpieler } from "../buehne/zustand";
import { useLernt } from "../pomodoro/lernt";
import { tauriTutorApi } from "../tutor/api";
import { TutorSteuerung } from "../tutor/steuerung";
import { TutorLeiste } from "../tutor/TutorLeiste";
import { Denkfeld } from "./Denkfeld";
import { useFarbschema } from "./farbschema";
import { bringeInSicht, marke, mitlaufZiel } from "./mitlaufen";
import { istBedienelement, istTextfeld, spielerTaste } from "./tasten";
import { bilanz, lerntInLektion, messwertText, STUFEN_SATZ, stufenName } from "./spieler-darstellung";
/** Keeps a component in sync with the controller. */
export function useSpieler(steuerung) {
    return useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
}
/**
 * The "Lernen" workspace: steps on the left, the applet in the middle, the thinking field on
 * the right, and the tutor in a bar of its own beside all of it. Keyboard first, see `tasten.ts`.
 */
export function Spieler({ steuerung, applet, onZurueck, empfehlung = null }) {
    const z = useSpieler(steuerung);
    const farbschema = useFarbschema();
    const [auswahl, setAuswahl] = useState([]);
    const rahmen = useRef(null);
    const tutor = useMemo(() => new TutorSteuerung(tauriTutorApi), []);
    // The key handler is registered once; it reads the latest choice through this ref.
    const auswahlRef = useRef(auswahl);
    auswahlRef.current = auswahl;
    const stand = z.stand;
    useLernt(lerntInLektion(stand), stand);
    // Only a mounted player is on screen; the feedback context keeps its lesson beyond that.
    useEffect(() => {
        meldeSpieler(true);
        return () => meldeSpieler(false);
    }, []);
    const aktuell = steuerung.aktuell();
    const spalteRef = useRef(null);
    const gezeigt = useRef(null);
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented)
                return;
            const st = steuerung.zustand().stand;
            if (!st)
                return;
            const aktiv = document.activeElement;
            const taste = spielerTaste(e, {
                phase: st.ansicht.phase,
                imTextfeld: istTextfeld(aktiv),
                aufBedienelement: istBedienelement(aktiv),
                papier: st.papier,
                pause: st.pause,
                haengerZeile: st.hilfe === "haenger_zeile",
                woranFrage: !!steuerung.aktuell()?.woran_frage,
            });
            if (!taste)
                return;
            if (steuerung.taste(taste)) {
                e.preventDefault();
                return;
            }
            const schritt = steuerung.aktuell();
            if (taste.art === "abschicken" && schritt?.frage?.art === "auswahl" && schritt.versuch_moeglich) {
                e.preventDefault();
                if (auswahlRef.current.length > 0) {
                    void steuerung.tu({ art: "auswahl", wahl: auswahlRef.current });
                }
                return;
            }
            if (taste.art === "option" && schritt?.frage?.art === "auswahl" && schritt.versuch_moeglich) {
                e.preventDefault();
                if (taste.nr < schritt.frage.optionen.length)
                    setAuswahl((a) => umschalten(a, taste.nr));
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [steuerung]);
    useEffect(() => {
        const onSicht = () => void steuerung.tu({ art: "hintergrund", an: document.hidden });
        document.addEventListener("visibilitychange", onSicht);
        return () => document.removeEventListener("visibilitychange", onSicht);
    }, [steuerung]);
    // A new step starts with an empty choice.
    useEffect(() => setAuswahl([]), [aktuell?.id]);
    // The left column follows the current step: a new step, hint, solution or explanation
    // comes into view (layout effect: scrolled before the first paint of the new content).
    const jetzt = stand?.ansicht.phase === "schritt" ? marke(aktuell) : null;
    const jetztSchluessel = jetzt ? `${jetzt.id}:${jetzt.hinweise}:${jetzt.loesung}:${jetzt.erklaerung}` : "";
    useLayoutEffect(() => {
        const ziel = mitlaufZiel(gezeigt.current, jetzt);
        gezeigt.current = jetzt;
        if (ziel && jetzt && spalteRef.current)
            bringeInSicht(spalteRef.current, jetzt.id, ziel, wenigerBewegung());
    }, [jetztSchluessel]);
    useEffect(() => {
        if (applet.art === "fehlt" && stand?.ansicht.applet)
            steuerung.appletFehlt();
    }, [applet.art, stand?.sitzung]);
    if (!stand)
        return null;
    const a = stand.ansicht;
    // On A there is no applet: no empty stage in the middle, only a line to sketch it oneself.
    const ausDemKopf = a.applet === "aus_dem_kopf";
    const mitApplet = a.applet !== null && !ausDemKopf;
    return (_jsxs("div", { className: "spieler-huelle", children: [_jsx("div", { className: "spieler-platz", children: _jsxs("section", { className: mitApplet ? "spieler drei" : "spieler zwei", "data-testid": "spieler", "data-phase": a.phase, "aria-label": stand.titel, children: [_jsxs("div", { className: "spieler-schritte", ref: spalteRef, children: [_jsxs("nav", { className: "brotkrumen klein", "aria-label": "Pfad", children: [_jsx("button", { className: "verweis", onClick: onZurueck, children: "Lektionen" }), _jsx("span", { "aria-hidden": "true", children: "/" }), _jsx("span", { "aria-current": "page", children: stand.titel })] }), _jsxs("header", { className: "spieler-kopf", children: [_jsx("h1", { children: stand.titel }), _jsxs("span", { className: "spieler-stufe", title: STUFEN_SATZ[a.stufe], children: [_jsx("span", { className: "modus-zeichen", "aria-hidden": "true", children: a.stufe }), _jsx("span", { className: "klein gedaempft", children: stufenName(a.stufe) })] })] }), _jsx(Markdown, { text: a.einleitung }), a.einleitung_bilder.map((b, i) => (_jsx(Abbildung, { pfad: b.pfad, text: b.text }, i))), ausDemKopf && (_jsx("p", { className: "spieler-kopfbild klein", children: "Ohne Applet: skizziere das Bild selbst, auf Papier oder im Kopf, bevor du weitergehst." })), a.schritte.map((s, i) => (_jsx(SchrittBlock, { s: s, aktuell: a.phase === "schritt" && i === a.schritte.length - 1, onErklaerung: () => void steuerung.tu({ art: "erklaerung" }) }, s.id)))] }), mitApplet && (_jsx("div", { className: "spieler-applet", children: applet.art === "da" ? (_jsx(AppletRahmen, { applet: applet.quelle, stufe: a.stufe, farbschema: farbschema, sperre: z.sperre, ausblenden: z.ausblenden, ref: rahmen, onBereit: () => {
                                    const b = rahmen.current?.bruecke();
                                    if (b)
                                        steuerung.appletBereit(b);
                                }, onNachricht: (n) => {
                                    if (n.typ === "wert")
                                        steuerung.messwert(n.name, n.wert, n.nr);
                                }, onKeinApplet: () => steuerung.appletFehlt() }, stand.sitzung)) : applet.art === "laedt" ? (_jsx("p", { className: "gedaempft", children: "Applet l\u00E4dt \u2026" })) : (_jsx("p", { className: "gedaempft", children: "Ohne Applet." })) })), _jsxs("aside", { className: "spieler-feld", "data-testid": "spieler-feld", children: [_jsx(Feld, { steuerung: steuerung, stand: stand, aktuell: aktuell, auswahl: auswahl, setAuswahl: setAuswahl, onZurueck: onZurueck, empfehlung: empfehlung }), z.zeile && (_jsx("p", { className: "spieler-zeile gedaempft", role: "status", children: z.zeile }))] })] }) }), _jsx(TutorLeiste, { steuerung: tutor, sitzung: stand.sitzung, stufe: a.stufe, hinweisMoeglich: !!aktuell?.hinweis_verfuegbar, onHinweis: () => void steuerung.tu({ art: "hinweis" }), schritt: aktuell, sperre: z.sperre, ausblenden: z.ausblenden })] }));
}
function umschalten(a, nr) {
    return a.includes(nr) ? a.filter((x) => x !== nr) : [...a, nr].sort((x, y) => x - y);
}
/** One revealed step in the left column. Only the current one highlights new terms. */
export function SchrittBlock({ s, aktuell, onErklaerung }) {
    return (_jsxs("article", { className: aktuell ? "schritt aktuell" : "schritt", "data-schritt": s.id, children: [_jsx("h2", { children: s.titel }), s.erklaerung !== null ? (_jsx(Markdown, { text: s.erklaerung })) : s.erklaerung_verfuegbar ? (aktuell && (_jsx("button", { onClick: onErklaerung, children: "Erkl\u00E4rung zeigen" }))) : (_jsx("p", { className: "gedaempft", children: "Verdeckt. Erst dein eigener Versuch." })), s.bilder.map((b, i) => (_jsx(Abbildung, { pfad: b.pfad, text: b.text }, i))), s.frage && _jsx(Markdown, { text: s.frage.text }), s.hinweise.length > 0 && (_jsx("ol", { className: "schritt-hinweise", children: s.hinweise.map((h, i) => (_jsx("li", { children: _jsx(Markdown, { text: h }) }, i))) })), s.loesung !== null && (_jsxs("div", { className: "schritt-loesung", children: [_jsx("p", { className: "gedaempft", children: "L\u00F6sung" }), _jsx(Markdown, { text: s.loesung })] })), s.checks.length > 0 && (_jsx("ul", { className: "schritt-checks", children: s.checks.map((c) => (_jsxs("li", { className: c.pflicht ? "pflicht" : undefined, "data-pflicht": c.pflicht ? "" : undefined, children: [_jsxs("span", { className: "schritt-check-name", children: [CHECK_NAME[c.buchstabe] ?? c.buchstabe, c.pflicht && (_jsx("span", { className: "schritt-check-pflicht", title: PFLICHT_TITEL, children: "Pflicht" }))] }), _jsx(Markdown, { text: c.text })] }, c.buchstabe))) }))] }));
}
/** The check bar E/G/V/O, written out: a lone letter in front of a sentence reads like a stray mark. */
const CHECK_NAME = {
    E: "Einheit",
    G: "Grenzfall",
    V: "Vorzeichen",
    O: "Größenordnung",
};
/** The one line that explains a mandatory check (docs/PLAN.md: every duty explains itself once). */
const PFLICHT_TITEL = "Dieser Fehlertyp hat sich bei dir gehäuft. Der Check bleibt Pflicht, bis er dreimal sauber war.";
/** The answers of „Woran lag's?“ in the order of docs/PLAN.md §4. */
const FEHLERTYPEN = [
    { typ: "modell", text: "Modell" },
    { typ: "gueltigkeit", text: "Gültigkeit" },
    { typ: "konzept", text: "Konzept" },
    { typ: "faktor", text: "Faktor/Vorzeichen" },
    { typ: "einheit", text: "Einheit" },
    { typ: "mathe", text: "Mathe" },
    { typ: "lesen", text: "Lesen" },
    { typ: "zeit", text: "Zeit" },
];
/**
 * „Woran lag's?“ after a wrong answer of unknown type, once the solution is in view: one click
 * names the type, Esc or „Überspringen“ drops the question. Neither costs anything.
 */
export function WoranFrage({ steuerung }) {
    return (_jsxs("div", { className: "feld-woran", role: "group", "aria-label": "Woran lag's?", "data-testid": "woran-frage", children: [_jsx("p", { className: "klein", children: "Woran lag's?" }), _jsxs("div", { className: "feld-woran-typen", children: [FEHLERTYPEN.map((f) => (_jsx("button", { "data-typ": f.typ, onClick: () => void steuerung.tu({ art: "fehlertyp", typ: f.typ }), children: f.text }, f.typ))), _jsxs("button", { className: "feld-woran-weg", "data-testid": "woran-weg", title: "\u00DCberspringen, kostet nichts", onClick: () => void steuerung.tu({ art: "fehlertyp_weg" }), children: ["\u00DCberspringen ", _jsx("kbd", { children: "Esc" })] })] })] }));
}
const ERGEBNIS = {
    richtig: "Stimmt.",
    falsch: "Noch nicht.",
    faktor_vorzeichen: "Fast: bis auf einen Faktor.",
    einheit: "Die Einheit passt nicht.",
    unlesbar: "Das kann ich nicht lesen.",
};
/** Unsent answers by session, phase and step; a sent one leaves. */
const ENTWUERFE = new Map();
/** The right column: what the learner does now. */
export function Feld({ steuerung, stand, aktuell, auswahl, setAuswahl, onZurueck, empfehlung = null }) {
    const a = stand.ansicht;
    // A draft lives beyond the player, so a switch of the tutor window or the view loses nothing.
    const schluessel = `${a.phase}:${aktuell?.id ?? ""}`;
    const entwurfKey = `${stand.sitzung}:${schluessel}`;
    const [text, setTextRoh] = useState(() => ENTWUERFE.get(entwurfKey) ?? "");
    // The text in the field was sent as it is; it is no unsent input any more (`buehne/vorrang`).
    const [gesendet, setGesendet] = useState(false);
    const setText = (t) => {
        setTextRoh(t);
        setGesendet(false);
        if (t.trim())
            ENTWUERFE.set(entwurfKey, t);
        else
            ENTWUERFE.delete(entwurfKey);
    };
    // "Weiß ich nicht" leaves no result behind; the field then offers the ways on (U4).
    const weissNicht = !!aktuell && steuerung.zustand().weissNicht === aktuell.id;
    const [sicherheit, setSicherheit] = useState(null);
    const feldRef = useRef(null);
    const tu = steuerung.tu.bind(steuerung);
    // A new step or phase starts with its own draft (usually none), focused if it accepts an attempt.
    useEffect(() => {
        setTextRoh(ENTWUERFE.get(entwurfKey) ?? "");
        setGesendet(false);
        setSicherheit(null);
    }, [entwurfKey]);
    const gesendetHaben = () => {
        ENTWUERFE.delete(entwurfKey);
        setGesendet(true);
    };
    const versuch = aktuell?.versuch_moeglich ?? false;
    useEffect(() => {
        if (versuch || a.phase === "kernaussage")
            feldRef.current?.focus();
    }, [schluessel, versuch]);
    if (stand.papier) {
        return (_jsxs("div", { className: "feld-papier", children: [_jsx("p", { children: "Auf Papier. Die Uhr steht." }), _jsxs("button", { onClick: () => void tu({ art: "papier", an: false }), children: ["Zur\u00FCck ", _jsx("kbd", { children: "Esc" })] })] }));
    }
    if (stand.pause) {
        return (_jsxs("div", { className: "feld-papier", children: [_jsx("p", { children: "Pause. Die Uhr steht." }), _jsxs("button", { onClick: () => void tu({ art: "pause_ende" }), children: ["Zur\u00FCck zur Aufgabe ", _jsx("kbd", { children: "Esc" })] })] }));
    }
    if (a.phase === "einleitung") {
        return (_jsxs("button", { className: "primaer", "data-testid": "los", onClick: () => void tu({ art: "weiter" }), children: ["Los ", _jsx("kbd", { children: "\u2192" })] }));
    }
    if (a.phase === "kernaussage") {
        return (_jsx(Denkfeld, { titel: "Deine Kernaussage in einem Satz", wert: text, onWert: setText, feldRef: feldRef, knopf: "Abschlie\u00DFen", bewahrt: true, onAbschicken: () => {
                gesendetHaben();
                void tu({ art: "ende", kernaussage: text });
            } }));
    }
    if (a.phase === "beendet") {
        const b = bilanz(a.schritte);
        return (_jsxs("div", { className: "feld-ende", "data-testid": "lektion-ende", children: [_jsxs("div", { className: "bilanz", "aria-label": "Bilanz der Lektion", children: [_jsx("p", { className: "etikett", children: "Bilanz" }), _jsxs("ul", { children: [_jsxs("li", { children: [_jsx("b", { children: b.allein }), " allein gel\u00F6st"] }), _jsxs("li", { children: [_jsx("b", { children: b.mitHilfe }), " mit Hinweis oder L\u00F6sung"] }), _jsxs("li", { children: [_jsx("b", { children: b.offen }), " \u00FCbersprungen oder offen"] })] })] }), a.eigene_kernaussage && (_jsxs(_Fragment, { children: [_jsx("p", { className: "gedaempft", children: "Deine Kernaussage" }), _jsx(Markdown, { text: a.eigene_kernaussage })] })), a.kernaussage && (_jsxs(_Fragment, { children: [_jsx("p", { className: "gedaempft", children: "Kernaussage der Lektion" }), _jsx(Markdown, { text: a.kernaussage })] })), _jsxs("div", { className: "feld-weiter", children: [empfehlung && (_jsxs("button", { className: "primaer", onClick: empfehlung.onStart, children: ["Weiter mit ", empfehlung.titel] })), _jsx("button", { className: empfehlung ? "" : "primaer", onClick: onZurueck, children: "Andere Lektion" })] })] }));
    }
    if (!aktuell)
        return null;
    const s = aktuell;
    const frage = s.frage;
    // After a wrong answer the next move is another try or a hint, not "Weiter" (U9).
    const falschOffen = s.ergebnis !== null && s.ergebnis !== "richtig" && !s.geloest;
    const hinweisZuerst = (falschOffen || weissNicht) && s.hinweis_stufen > 0 && s.hinweis_verfuegbar;
    const weiterHaupt = a.weiter_moeglich && !falschOffen && !(weissNicht && !s.geloest);
    function abschicken() {
        if (frage?.art === "auswahl") {
            void tu({ art: "auswahl", wahl: auswahl, sicherheit });
        }
        else {
            gesendetHaben();
            void tu({ art: "versuch", text, sicherheit });
        }
    }
    return (_jsxs("div", { className: "feld", children: [s.wette && _jsx(Wette, { w: s.wette, onWetten: (wahl) => void tu({ art: "wetten", wahl }) }, s.id), frage?.art === "auswahl" && (
            // The options stay after answering, the chosen ones ticked (U8).
            _jsxs("fieldset", { className: "feld-auswahl", disabled: !versuch, children: [frage.optionen.map((o, i) => (_jsxs("label", { className: auswahl.includes(i) ? "gewaehlt" : undefined, children: [_jsx("input", { type: "checkbox", checked: auswahl.includes(i), onChange: () => setAuswahl(umschalten(auswahl, i)) }), _jsx("kbd", { children: i + 1 }), " ", _jsx(Markdown, { text: o })] }, i))), versuch && (_jsxs("button", { className: "primaer", disabled: auswahl.length === 0, onClick: abschicken, children: ["Pr\u00FCfen ", _jsx("kbd", { children: "Strg+Enter" })] }))] })), versuch && frage?.art !== "auswahl" && (_jsx(Denkfeld, { titel: frage ? "Deine Antwort" : "Was kommt als Nächstes? Erst aus dem Kopf.", wert: text, onWert: (t) => {
                    setText(t);
                    steuerung.eingabe();
                }, feldRef: feldRef, bewahrt: true, gesendet: gesendet, onFokus: (fokus) => void tu({ art: "denkfeld", fokus }), sicherheit: sicherheit, onSicherheit: setSicherheit, knopf: "Pr\u00FCfen", onAbschicken: abschicken })), stand.hilfe === "haenger_zeile" && _jsx(HaengerZeile, { steuerung: steuerung, kleinerMoeglich: stand.kleiner_moeglich }), s.ergebnis && (_jsxs("div", { className: "feld-ergebnis", "data-testid": "ergebnis", "data-ergebnis": s.ergebnis, children: [_jsx("p", { children: ERGEBNIS[s.ergebnis] }), s.meldung && _jsx("p", { className: "gedaempft", children: s.meldung }), s.rueckfrage && _jsx(Markdown, { text: s.rueckfrage })] })), s.fehler_satz && (_jsx("p", { className: "feld-fehlersatz gedaempft", "data-testid": "fehler-satz", children: s.fehler_satz })), s.woran_frage && _jsx(WoranFrage, { steuerung: steuerung }), weissNicht && !s.ergebnis && !s.geloest && (_jsxs("div", { className: "feld-weissnicht", role: "status", children: [_jsx("p", { children: "Kein Problem. So kommst du weiter:" }), _jsxs("div", { className: "feld-knoepfe", children: [s.erklaerung === null && s.erklaerung_verfuegbar && (_jsx("button", { onClick: () => void tu({ art: "erklaerung" }), children: "Erkl\u00E4rung lesen" })), s.hinweis_stufen > 0 && s.hinweis_verfuegbar && (_jsxs("button", { className: "primaer", onClick: () => void tu({ art: "hinweis" }), children: ["Hinweis ", _jsx("kbd", { children: "H" })] })), s.loesung_verfuegbar && s.loesung === null && (_jsx("button", { onClick: () => void tu({ art: "loesung" }), children: "L\u00F6sung zeigen" }))] })] })), falschOffen && versuch && (_jsx("p", { className: "gedaempft klein", children: "Versuch es noch einmal, oder nimm einen Hinweis." })), s.vergleich_offen && (_jsxs("div", { className: "feld-vergleich", children: [_jsx("p", { children: "Vergleiche deine Antwort mit der L\u00F6sung." }), _jsx("button", { onClick: () => void tu({ art: "selbstvergleich", richtig: true }), children: "Passt" }), " ", _jsx("button", { onClick: () => void tu({ art: "selbstvergleich", richtig: false }), children: "Passt nicht" })] })), _jsxs("div", { className: "feld-knoepfe", children: [versuch && !weissNicht && (_jsxs("button", { "data-testid": "weiss-nicht", onClick: () => void tu({ art: "weiss_nicht" }), children: ["Wei\u00DF ich nicht ", _jsx("kbd", { children: "W" })] })), s.hinweis_stufen > 0 && !(weissNicht && !s.ergebnis) && (_jsx("button", { className: [
                            "taste-h",
                            stand.hilfe === "h_leuchten" ? "leuchtet" : "",
                            hinweisZuerst ? "primaer" : "",
                            // Before the gate the core refuses a hint; the button says so instead of looking ready
                            // (unless it glows: then it is the way to „Weiß ich nicht“ and must stay visible).
                            s.tor === "zu" && stand.hilfe !== "h_leuchten" ? "wartet" : "",
                        ]
                            .filter(Boolean)
                            .join(" "), "aria-label": "Hinweis", "data-testid": "hinweis", title: s.tor === "zu" ? "Hinweise gibt es nach deinem ersten Versuch" : "Hinweis (H, im Feld Alt+H)", onClick: () => void tu({ art: "hinweis" }), children: hinweisZuerst ? "Hinweis H" : "H" })), s.loesung_verfuegbar && !(weissNicht && !s.ergebnis && !s.geloest) && (_jsx("button", { onClick: () => void tu({ art: "loesung" }), children: "L\u00F6sung zeigen" })), _jsxs("button", { onClick: () => void tu({ art: "papier", an: true }), children: ["Rechne auf Papier ", _jsx("kbd", { children: "P" })] })] }), _jsxs("div", { className: "feld-weiter", children: [_jsxs("button", { className: weiterHaupt ? "primaer" : "", "data-testid": "weiter", disabled: !a.weiter_moeglich, onClick: () => void tu({ art: "weiter" }), children: ["Weiter ", _jsx("kbd", { children: "\u2192" })] }), _jsxs("button", { "data-testid": "spaeter", onClick: () => void tu({ art: "ueberspringen" }), title: "Straffrei, die Aufgabe bleibt offen", children: ["Sp\u00E4ter ", _jsx("kbd", { children: "Esc" })] })] })] }));
}
const HAENGER_OPTIONEN = [
    { wahl: "kleiner_machen", text: "Kleiner machen", taste: "Alt+1", titel: "Der nächste Hinweis als Brücke" },
    { wahl: "parken", text: "Parken", taste: "Alt+2", titel: "Straffrei offen lassen und weiter" },
    { wahl: "pause", text: "Pause", taste: "Alt+3", titel: "Die Uhr hält an, bis du zurückkommst" },
];
/**
 * The Haenger line (K6): quiet, under the thinking field, never together with the glowing `H`
 * (the core shows one or the other). Esc or × dismisses it without a trace. Without a next
 * hint „Kleiner machen“ stays visible but greyed out, so the line keeps its shape.
 */
export function HaengerZeile({ steuerung, kleinerMoeglich }) {
    const aus = (wahl) => wahl === "kleiner_machen" && !kleinerMoeglich;
    return (_jsxs("div", { className: "feld-haenger gedaempft", role: "group", "aria-label": "H\u00E4nger", children: [HAENGER_OPTIONEN.map((o, i) => (_jsxs(Fragment, { children: [i > 0 && _jsx("span", { "aria-hidden": "true", children: "\u00B7" }), _jsxs("button", { title: aus(o.wahl) ? "Kleiner geht dieser Schritt nicht" : o.titel, disabled: aus(o.wahl), onClick: () => steuerung.haenger({ art: "haenger_wahl", wahl: o.wahl }), children: [o.text, " ", _jsx("kbd", { children: o.taste })] })] }, o.wahl))), _jsx("button", { className: "feld-haenger-weg", "aria-label": "Wegwischen", title: "Wegwischen (Esc)", onClick: () => steuerung.haenger({ art: "haenger_weg" }), children: "\u00D7" })] }));
}
function Wette({ w, onWetten }) {
    const [zahl, setZahl] = useState("");
    const st = w.stand;
    return (_jsxs("div", { className: "feld-wette", children: [_jsx("p", { children: w.frage }), st.stand === "offen" &&
                (w.optionen.length > 0 ? (_jsx("div", { className: "feld-wette-optionen", children: w.optionen.map((o, i) => (_jsxs("button", { "data-testid": "wette-option", onClick: () => onWetten(i), children: [_jsx("kbd", { children: i + 1 }), " ", o] }, i))) })) : (_jsxs("form", { onSubmit: (e) => {
                        e.preventDefault();
                        if (zahl.trim() === "")
                            return;
                        onWetten(zahl);
                    }, children: [_jsx("input", { type: "text", inputMode: "decimal", value: zahl, onChange: (e) => setZahl(e.target.value) }), " ", _jsx("button", { type: "submit", children: "Wetten" })] }))), st.stand === "misst" && _jsx("p", { className: "gedaempft", children: "Schau zu, das Applet misst \u2026" }), st.stand === "fertig" && (_jsx("p", { className: "gedaempft", children: st.gemessen === null
                    ? "Keine Messung, die Wette zählt nicht."
                    : `Gemessen: ${messwertText(st.gemessen)}. ${st.richtig ? "Deine Vorhersage trifft." : "Anders als vorhergesagt. Woran liegt das?"}` }))] }));
}
