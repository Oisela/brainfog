import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { useTutorBelegen } from "../tutor/frei/belegt";
import { korrekturKeyDa, korrekturVorschlaege, pdfStand, probeAbgeben, probeAufgaben, probeAuswertung, probeErwarten, probeKorrigieren, probePausieren, probeStarten, probeUhr, probeWeiter, } from "../api";
import { Abbildung } from "../bild/Abbildung";
import { SymbolBild } from "../design/SymbolBild";
import { Markdown } from "../markdown/Markdown";
import { steuerungProbe } from "../steuerung/api";
import { lies, schreib } from "../einstellungen/speicher";
import { WasDran } from "../steuerung/WasDran";
import { KorrekturTutor } from "./KorrekturTutor";
import { PdfFenster } from "./PdfFenster";
import { Ablauf, Erlaubt, merkeAblaufGesehen, PdfHinweis } from "./ProbeStart";
import { brauchtErwartung, differenzSatz, einschaetzungText, FEHLERTYPEN, fehlertypFuerTaste, fehlertypText, haeufigsteFehler, ignoriertText, kiStandText, limitVorgabe, noteText, parseLimit, parsePunkte, punkteText, restAnteil, restText, teilTitel, tempoSatz, ueberzogenText, unterpunkt, zahlText, ZEIT_UM_TEXT, } from "./pruefungen-darstellung";
import "./probepruefung.css";
/** Text or PDF: the last choice stays, it is a matter of habit. */
const ANSICHT_SCHLUESSEL = "probe-aufgaben-als";
/** One line of Markdown (a title may hold formulas) that stays in its row. */
function TitelText({ text, className = "probe-teil-titel" }) {
    return (_jsx("span", { className: className, children: _jsx(Markdown, { text: text }) }));
}
/** Number and title of a linked task. */
function TeilName({ nr, titel }) {
    return (_jsxs("span", { className: "probe-teil-name", children: [_jsx("span", { className: "mono", children: nr }), titel && _jsx(TitelText, { text: titel })] }));
}
/** A part as a heading: its number in the margin, its topic, and what it asks for below. */
function TeilKopf({ nr, titel }) {
    const t = titel ? teilTitel(titel) : null;
    return (_jsxs("span", { className: "probe-kopfzeile", children: [_jsx("span", { className: "probe-nr mono", children: nr }), t && (_jsxs("span", { className: "probe-kopftext", children: [_jsx(TitelText, { text: t.kopf }), t.rest && _jsx(TitelText, { text: t.rest, className: "probe-teil-titel probe-teil-rest" })] }))] }));
}
/** A linked past exam task as "I.1 Fermigas: …", formulas set. */
function UnterpunktName({ titel }) {
    const u = unterpunkt(titel);
    return u.nr === null ? (_jsx(TitelText, { text: u.text, className: "probe-teil-titel probe-teil-titel-allein" })) : (_jsx(TeilName, { nr: u.nr, titel: u.text }));
}
/**
 * The task texts of one part, folded. While the clock runs only the task is shown, never
 * hints or the solution. Without a linked lesson the exam sheet is named instead.
 */
function AufgabeText({ teil, blatt }) {
    const texte = teil.altaufgaben ?? [];
    if (texte.length === 0) {
        const wo = teil.link ?? blatt;
        return wo ? _jsxs("p", { className: "gedaempft klein", children: ["Aufgabenblatt: ", wo] }) : null;
    }
    return (_jsx("div", { className: "probe-unterpunkte", children: texte.map((a) => (_jsxs("details", { className: "probe-text", children: [_jsx("summary", { children: texte.length > 1 ? _jsx(UnterpunktName, { titel: a.titel }) : "Aufgabentext" }), _jsxs("div", { className: "probe-text-inhalt", children: [a.bilder?.map((b, i) => (_jsx(Abbildung, { pfad: b.pfad, text: b.text }, i))), _jsx(Markdown, { text: a.aufgabe })] })] }, a.lektion))) }));
}
function Aufgabenliste({ pruefung, teile, }) {
    if (!pruefung)
        return null;
    const blatt = pruefung.link ?? null;
    if (!teile || teile.length === 0) {
        return blatt ? _jsxs("p", { className: "gedaempft", children: ["Aufgabenblatt: ", blatt] }) : null;
    }
    return (_jsx("ol", { className: "liste-schlicht probe-aufgaben", "aria-label": "Teilaufgaben", children: teile.map((t) => (_jsxs("li", { className: "probe-teil", children: [_jsxs("span", { className: "probe-teil-kopf", children: [_jsx(TeilKopf, { nr: t.nr, titel: t.titel }), _jsx("span", { className: "probe-punkte", children: punkteText(t.punkte) })] }), _jsx(AufgabeText, { teil: t, blatt: blatt })] }, t.nr))) }));
}
/** The parts beside the PDF: what they are worth and, where the data knows it, their page. */
function TeileNebenPdf({ teile, seiten, onSeite, }) {
    if (!teile || teile.length === 0)
        return null;
    return (_jsx("ol", { className: "liste-schlicht probe-pdf-teile", "aria-label": "Teilaufgaben", children: teile.map((t) => {
            const seite = seiten.get(t.nr);
            return (_jsxs("li", { children: [_jsx(TeilKopf, { nr: t.nr, titel: t.titel }), _jsx("span", { className: "probe-punkte", children: punkteText(t.punkte) }), seite !== undefined && (_jsxs("button", { className: "verweis klein", onClick: () => onSeite(seite), children: ["Seite ", seite] }))] }, t.nr));
        }) }));
}
/** The solutions of a part's linked lessons, folded, for the self-correction. */
function Loesungen({ teil }) {
    const texte = (teil?.altaufgaben ?? []).filter((a) => a.loesung);
    if (texte.length === 0)
        return null;
    return (_jsxs("details", { className: "probe-text korrektur-loesung", children: [_jsx("summary", { children: "L\u00F6sung ansehen" }), _jsx("div", { className: "probe-text-inhalt", children: texte.map((a) => (_jsxs("div", { className: "stapel", children: [texte.length > 1 && (_jsx("div", { className: "probe-unterpunkt-kopf", children: _jsx(UnterpunktName, { titel: a.titel }) })), _jsx(Markdown, { text: a.loesung ?? "" })] }, a.lektion))) })] }));
}
function KorrekturZeile({ probe, teil, daten, eingabe, onGespeichert, mitTutor, vorschlag, }) {
    const [punkte, setPunkte] = useState(teil.erreicht === null ? "" : zahlText(teil.erreicht));
    const [fehlertyp, setFehlertyp] = useState(teil.fehler);
    const [notiz, setNotiz] = useState(teil.notiz ?? "");
    const [meldung, setMeldung] = useState(null);
    const [gespeichert, setGespeichert] = useState(teil.erreicht !== null);
    // Taken over into the fields, not saved: that stays a step of its own.
    const [uebernommen, setUebernommen] = useState(null);
    const punkteFeld = useRef(null);
    function uebernehme(v) {
        setPunkte(zahlText(v.punkte ?? 0));
        if (v.fehler)
            setFehlertyp(v.fehler);
        setUebernommen(v.id);
        setGespeichert(false);
        punkteFeld.current?.focus();
    }
    async function speichern() {
        const wert = parsePunkte(punkte, teil.max);
        if (wert === null) {
            setMeldung(`0 bis ${zahlText(teil.max)} in halben Punkten`);
            return;
        }
        try {
            await probeKorrigieren(probe, teil.nr, wert, fehlertyp, notiz.trim() || null, uebernommen);
            setMeldung(null);
            setGespeichert(true);
            onGespeichert();
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    function onTaste(e) {
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            void speichern();
        }
    }
    // The digits 1 to 8 pick the error type only on the error group, so they stay usable
    // as numbers in the points field.
    function onFehlerTaste(e) {
        if (e.ctrlKey || e.metaKey || e.altKey)
            return;
        const typ = fehlertypFuerTaste(e.key);
        if (typ) {
            setFehlertyp((alt) => (alt === typ ? null : typ));
            setGespeichert(false);
            e.preventDefault();
        }
        else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
            setFehlertyp(null);
            setGespeichert(false);
            e.preventDefault();
        }
    }
    return (_jsxs("li", { className: "korrektur-zeile", onKeyDown: onTaste, children: [_jsxs("span", { className: "korrektur-nr", children: [_jsx(TeilKopf, { nr: teil.nr, titel: daten?.titel }), teil.familie && _jsx("span", { className: "gedaempft klein korrektur-familie", children: teil.familie })] }), _jsxs("label", { className: "korrektur-punkte", children: [_jsxs("span", { className: "gedaempft", children: ["von ", zahlText(teil.max)] }), _jsx("input", { ref: (el) => {
                            punkteFeld.current = el;
                            eingabe(el);
                        }, inputMode: "decimal", size: 4, "aria-label": `Punkte für Teilaufgabe ${teil.nr}`, value: punkte, onChange: (e) => {
                            setPunkte(e.target.value);
                            setGespeichert(false);
                        } })] }), _jsx("div", { className: "fehlertypen", role: "group", tabIndex: 0, "aria-label": "Fehlertyp, Tasten 1 bis 8, optional", onKeyDown: onFehlerTaste, children: FEHLERTYPEN.map((f) => (_jsxs("button", { type: "button", tabIndex: -1, "aria-pressed": fehlertyp === f.typ, title: `${f.text} (${f.taste})`, onClick: () => {
                        setFehlertyp((alt) => (alt === f.typ ? null : f.typ));
                        setGespeichert(false);
                    }, children: [_jsx("kbd", { children: f.taste }), " ", f.text] }, f.typ))) }), _jsx("input", { className: "korrektur-notiz", placeholder: "Notiz (optional)", "aria-label": `Notiz zu Teilaufgabe ${teil.nr}`, value: notiz, onChange: (e) => {
                    setNotiz(e.target.value);
                    setGespeichert(false);
                } }), _jsx("span", { className: "gedaempft korrektur-status", "aria-live": "polite", children: meldung ?? (gespeichert ? "gespeichert" : uebernommen ? "Vom Tutor übernommen, Enter speichert" : "Enter speichert") }), teil.vom_tutor && gespeichert && (_jsx("span", { className: "gedaempft klein", children: teil.tutor_punkte != null ? `Vom Tutor vorgeschlagen: ${zahlText(teil.tutor_punkte)}` : "Nach einem Vorschlag des Tutors" })), _jsx(Loesungen, { teil: daten }), mitTutor && _jsx(KorrekturTutor, { probe: probe, nr: teil.nr, start: vorschlag, onUebernehmen: uebernehme })] }));
}
/** Entries the core did not count; shown during the correction too, not only at the end. */
function NichtGewertet({ a }) {
    if (a.ignoriert.length === 0)
        return null;
    return (_jsx("ul", { className: "liste-schlicht gedaempft hinweis", "aria-label": "Nicht gewertete Eintr\u00E4ge", children: a.ignoriert.map((i, k) => (_jsx("li", { children: ignoriertText(i) }, k))) }));
}
function AuswertungBlock({ a, onEnde }) {
    const tempo = tempoSatz(a.minuten_pro_punkt, a.soll_minuten_pro_punkt, a.minuten);
    const fehler = haeufigsteFehler(a.fehler);
    const [lage, setLage] = useState(null);
    // Correcting again changes what follows from the exam.
    const korrektur = JSON.stringify(a.teilaufgaben);
    useEffect(() => {
        let aktuell = true;
        // What follows from it is a help on top: the evaluation stands without it.
        steuerungProbe(a.probe).then((l) => aktuell && setLage(l), () => { });
        return () => {
            aktuell = false;
        };
    }, [a.probe, korrektur]);
    return (_jsxs("section", { className: "karte stapel auswertung", "aria-labelledby": "auswertung-titel", children: [_jsx("h2", { id: "auswertung-titel", children: "Auswertung" }), _jsxs("p", { className: "auswertung-punkte", children: [punkteText(a.erreicht), " von ", zahlText(a.max), a.erwartet !== null && (_jsxs("span", { className: "gedaempft", children: [" \u00B7 erwartet: ", zahlText(a.erwartet)] }))] }), a.note && _jsx("p", { className: "note", children: noteText(a.note) }), a.differenz !== null && _jsx("p", { children: differenzSatz(a.differenz) }), tempo && _jsx("p", { children: tempo }), a.ueberzogen_min > 0 && (_jsxs("p", { className: "gedaempft", children: [zahlText(a.ueberzogen_min), " Min. \u00FCber dem Limit weitergerechnet."] })), a.pro_familie.length > 0 && (_jsxs(_Fragment, { children: [_jsx("h3", { children: "Je Familie" }), _jsx("ul", { className: "liste-schlicht", children: a.pro_familie.map((f) => (_jsxs("li", { children: [f.familie, _jsxs("span", { className: "gedaempft", children: [" ", "\u00B7 ", zahlText(f.erreicht), " von ", zahlText(f.max)] })] }, f.familie))) })] })), fehler.length > 0 && (_jsxs(_Fragment, { children: [_jsx("h3", { children: "H\u00E4ufigste Fehlertypen" }), _jsx("ul", { className: "liste-schlicht", children: fehler.map((f) => (_jsxs("li", { children: [fehlertypText(f.typ), _jsxs("span", { className: "gedaempft", children: [" \u00B7 ", f.anzahl, "\u00D7"] })] }, f.typ))) })] })), lage && (_jsx(WasDran, { lage: lage, ebene: "h3", ruhig: "In dieser Probepr\u00FCfung hat nichts gehakt, was jetzt Vorrang h\u00E4tte.", vorher: onEnde }))] }));
}
export function Probepruefung({ ziel, onEnde }) {
    const titelId = useId();
    const titel = ziel.art === "neu" ? ziel.pruefung.titel : ziel.titel;
    const pruefung = ziel.pruefung ?? null;
    // The list hides the parts of an untouched exam; a started mock exam fetches them itself.
    const verborgen = pruefung !== null && pruefung.teilaufgaben === null;
    const [probeTeile, setProbeTeile] = useState(null);
    const [phase, setPhase] = useState(ziel.art === "neu" ? "start" : "rechnen");
    // While the clock runs nothing may help, so the panel is gone from the whole app.
    useTutorBelegen(phase === "rechnen");
    const [probe, setProbe] = useState(ziel.art === "weiter" ? ziel.probe : null);
    const [uhr, setUhr] = useState(null);
    const [auswertung, setAuswertung] = useState(null);
    const [limit, setLimit] = useState(limitVorgabe(ziel.art === "neu" ? ziel.pruefung.dauer_min : null));
    const [erwartung, setErwartung] = useState("");
    const [fehler, setFehler] = useState(null);
    const [pdf, setPdf] = useState(null);
    const [pdfFehler, setPdfFehler] = useState(null);
    const [pdfStandNr, setPdfStandNr] = useState(0);
    const [als, setAls] = useState(lies(ANSICHT_SCHLUESSEL) === "pdf" ? "pdf" : "text");
    const [sprung, setSprung] = useState(null);
    const [teilSeiten, setTeilSeiten] = useState(new Map());
    const wurzel = useRef(null);
    const punkteFelder = useRef([]);
    const erwartungFeld = useRef(null);
    const [mitTutor, setMitTutor] = useState(false);
    const [vorschlaege, setVorschlaege] = useState([]);
    const meldeFehler = (e) => setFehler(String(e));
    // One action at a time: key repeat or a double click must not start, pause or hand in twice.
    const beschaeftigt = useRef(false);
    const [startet, setStartet] = useState(false);
    const [aktionLaeuft, setAktionLaeuft] = useState(false);
    async function exklusiv(f) {
        if (beschaeftigt.current)
            return;
        beschaeftigt.current = true;
        setAktionLaeuft(true);
        try {
            await f();
        }
        finally {
            beschaeftigt.current = false;
            setAktionLaeuft(false);
        }
    }
    const ladeAuswertung = useCallback(async (p) => {
        setAuswertung(await probeAuswertung(p));
    }, []);
    // Resuming: the clock decides whether the exam is still running or already handed in.
    useEffect(() => {
        if (ziel.art !== "weiter")
            return;
        probeUhr(ziel.probe)
            .then(async (u) => {
            setUhr(u);
            if (u.abgegeben) {
                await ladeAuswertung(ziel.probe);
                setPhase("nach");
            }
        })
            .catch(meldeFehler);
    }, [ziel, ladeAuswertung]);
    // The clock itself is the core's; here it is only asked once a second.
    useEffect(() => {
        if (phase !== "rechnen" || !probe)
            return;
        let aktuell = true;
        let timer;
        // Only an error of the poll itself is cleared by a later successful poll; the error
        // of an action (e.g. a failed hand-in) must stay until the user acts again.
        let eigenerFehler = false;
        // The next request is scheduled only after the answer, so at most one is ever open.
        const frage = () => probeUhr(probe)
            .then((u) => {
            if (!aktuell)
                return;
            setUhr(u);
            if (eigenerFehler) {
                eigenerFehler = false;
                setFehler(null);
            }
        })
            .catch((e) => {
            if (!aktuell)
                return;
            eigenerFehler = true;
            meldeFehler(e);
        })
            .finally(() => {
            if (aktuell)
                timer = window.setTimeout(frage, 1000);
        });
        void frage();
        return () => {
            aktuell = false;
            window.clearTimeout(timer);
        };
    }, [phase, probe]);
    // Fetched again after the hand-in, when the core adds the solutions.
    useEffect(() => {
        if (!verborgen || !probe || phase === "start")
            return;
        let aktuell = true;
        probeAufgaben(probe)
            .then((t) => {
            if (aktuell)
                setProbeTeile(t);
        })
            .catch((e) => {
            if (aktuell)
                meldeFehler(e);
        });
        return () => {
            aktuell = false;
        };
    }, [verborgen, probe, phase]);
    const teile = verborgen ? probeTeile : (pruefung?.teilaufgaben ?? null);
    const blattLink = pruefung?.link ?? teile?.find((t) => t.link)?.link ?? null;
    // Only a help: without an answer the exam runs on its task texts, as it always did.
    useEffect(() => {
        if (!blattLink)
            return;
        let aktuell = true;
        pdfStand(blattLink).then((s) => aktuell && setPdf(s), () => { });
        return () => {
            aktuell = false;
        };
    }, [blattLink, pdfStandNr]);
    useEffect(() => {
        const mitLink = (teile ?? []).filter((t) => t.link);
        if (mitLink.length === 0)
            return;
        let aktuell = true;
        Promise.all(mitLink.map((t) => pdfStand(t.link))).then((staende) => {
            if (!aktuell)
                return;
            const seiten = new Map();
            staende.forEach((s, i) => s?.seite && seiten.set(mitLink[i].nr, s.seite));
            setTeilSeiten(seiten);
        }, () => { });
        return () => {
            aktuell = false;
        };
    }, [teile]);
    // Only with a key, and only once the correction is on. The own correction works without it.
    useEffect(() => {
        if (phase !== "nach" || !probe)
            return;
        let aktuell = true;
        korrekturKeyDa().then((da) => {
            if (!aktuell || !da)
                return;
            setMitTutor(true);
            korrekturVorschlaege(probe).then((v) => aktuell && setVorschlaege(v), () => { });
        }, () => { });
        return () => {
            aktuell = false;
        };
    }, [phase, probe]);
    const hatText = teile?.some((t) => (t.altaufgaben ?? []).length > 0) ?? false;
    const pdfDa = pdf?.vorhanden === true && pdfFehler === null;
    const zeigePdf = pdf !== null && pdfDa && (als === "pdf" || !hatText);
    useEffect(() => {
        if (phase === "nach" && auswertung && brauchtErwartung(auswertung)) {
            erwartungFeld.current?.focus();
        }
    }, [phase, auswertung]);
    function starte() {
        if (ziel.art !== "neu")
            return Promise.resolve();
        const min = parseLimit(limit);
        if (min === null) {
            setFehler("Das Limit braucht ganze Minuten, mindestens 1.");
            return Promise.resolve();
        }
        return exklusiv(async () => {
            setStartet(true);
            try {
                setFehler(null);
                setProbe(await probeStarten(ziel.pruefung.id, min));
                merkeAblaufGesehen();
                setPhase("rechnen");
            }
            catch (e) {
                meldeFehler(e);
            }
            finally {
                setStartet(false);
            }
        });
    }
    function pauseOderWeiter() {
        if (!probe || !uhr || uhr.abgegeben)
            return Promise.resolve();
        return exklusiv(async () => {
            try {
                if (uhr.laeuft)
                    await probePausieren(probe);
                else
                    await probeWeiter(probe);
                setUhr(await probeUhr(probe));
                setFehler(null);
            }
            catch (e) {
                meldeFehler(e);
            }
        });
    }
    function gibAb() {
        if (!probe)
            return Promise.resolve();
        return exklusiv(async () => {
            try {
                setFehler(null);
                await probeAbgeben(probe);
                await ladeAuswertung(probe);
                setPhase("nach");
            }
            catch (e) {
                meldeFehler(e);
            }
        });
    }
    async function speichereErwartung() {
        if (!probe || !auswertung)
            return;
        const wert = parsePunkte(erwartung, auswertung.max);
        if (wert === null) {
            setFehler(`Bitte 0 bis ${zahlText(auswertung.max)} in halben Punkten.`);
            return;
        }
        try {
            setFehler(null);
            await probeErwarten(probe, wert);
            await ladeAuswertung(probe);
            // The expectation field is gone now; continue in the first points field.
            window.setTimeout(() => punkteFelder.current[0]?.focus(), 0);
        }
        catch (e) {
            meldeFehler(e);
        }
    }
    // Latest handlers for the document listener below, without re-registering every second.
    const aktionen = useRef({ pauseOderWeiter, gibAb, onEnde, phase });
    aktionen.current = { pauseOderWeiter, gibAb, onEnde, phase };
    useEffect(() => {
        // Text fields keep their keys, and so does the enlarged image: Space on its close button
        // closes it instead of pausing the clock behind it.
        const imTextfeld = (t) => t instanceof HTMLInputElement ||
            t instanceof HTMLTextAreaElement ||
            t instanceof HTMLSelectElement ||
            (t instanceof Element && t.closest(".bild-dialog") !== null);
        // Bubble phase on `document` runs before the shell's listener on `window`;
        // stopping propagation keeps the shell's shortcuts out of this full-screen mode.
        function onKey(e) {
            const a = aktionen.current;
            const strg = e.ctrlKey || e.metaKey;
            if (e.repeat && (e.key === " " || e.key === "Enter")) {
                // Holding a key must not trigger an action again.
                if (a.phase === "rechnen" && (e.key === " " ? !imTextfeld(e.target) : strg)) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }
            if (a.phase === "rechnen" && e.key === " " && !imTextfeld(e.target)) {
                void a.pauseOderWeiter();
            }
            else if (a.phase === "rechnen" && e.key === "Enter" && strg) {
                void a.gibAb();
            }
            else {
                // Other Ctrl shortcuts (view switch) are blocked from the shell, but copy and
                // paste in the fields keep working because the default action is left alone.
                if (strg)
                    e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
        }
        // A button must not also "click" on Space; the key was already used above.
        function onKeyUp(e) {
            if (aktionen.current.phase === "rechnen" && e.key === " " && !imTextfeld(e.target)) {
                e.preventDefault();
            }
        }
        document.addEventListener("keydown", onKey);
        document.addEventListener("keyup", onKeyUp);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("keyup", onKeyUp);
        };
    }, []);
    const zeitUm = uhr !== null && !uhr.abgegeben && uhr.rest_s === 0;
    const pausiert = uhr !== null && !uhr.abgegeben && !uhr.laeuft;
    return (_jsxs(Dialog, { schleier: false, className: zeigePdf && phase === "rechnen" ? "probe probe-mit-pdf" : "probe", "aria-labelledby": titelId, ref: wurzel, fokusAuf: wurzel, onSchliessen: onEnde, children: [_jsxs("header", { className: "probe-kopf", children: [_jsxs("div", { className: "probe-kopf-innen", children: [_jsxs("div", { className: "probe-kopf-titel", children: [_jsx("h1", { id: titelId, children: titel }), _jsxs("span", { className: "gedaempft klein", children: [_jsx("kbd", { children: "Esc" }), " verlassen \u00B7 die Probepr\u00FCfung bleibt erhalten"] })] }), phase === "rechnen" && (_jsxs("div", { className: "probe-uhr", children: [_jsx("p", { className: "rest", "aria-live": "off", children: uhr ? (pausiert ? `${restText(uhr.rest_s)} · pausiert` : restText(uhr.rest_s)) : "…" }), _jsxs("div", { className: "probe-knoepfe", children: [_jsxs("button", { className: "mit-symbol", disabled: aktionLaeuft, onClick: () => void pauseOderWeiter(), children: [_jsx(SymbolBild, { name: pausiert ? "weiter" : "pause" }), pausiert ? "Weiter" : "Pause", " ", _jsx("kbd", { children: "Leertaste" })] }), _jsxs("button", { className: "primaer mit-symbol", disabled: aktionLaeuft, onClick: () => void gibAb(), children: [_jsx(SymbolBild, { name: "haken" }), "Abgeben ", _jsx("kbd", { children: "Strg+Enter" })] })] })] }))] }), phase === "rechnen" && uhr && (_jsx("span", { className: pausiert ? "probe-zeit pausiert" : "probe-zeit", "aria-hidden": "true", children: _jsx("i", { style: { transform: `scaleX(${restAnteil(uhr.rest_s, uhr.limit_s)})` } }) }))] }), _jsxs("div", { className: "probe-innen", children: [phase === "start" && (_jsxs("div", { className: "karte probe-mitte", children: [_jsx("p", { children: "Rechne auf Papier. Die Uhr startet mit \u201EUhr starten\u201C." }), pruefung?.einschaetzung && _jsx("p", { className: "gedaempft klein", children: einschaetzungText(pruefung) }), pruefung?.art === "ki_probe" && _jsx("p", { className: "gedaempft klein", children: kiStandText(pruefung) }), _jsx(Erlaubt, { text: ziel.art === "neu" ? (ziel.erlaubt ?? null) : null }), pdf && _jsx(PdfHinweis, { pdf: pdf, fehler: pdfFehler, vorStart: true, onOrdner: () => setPdfStandNr((n) => n + 1) }), _jsx(Ablauf, {}), _jsxs("label", { className: "limit", children: [_jsx("span", { children: "Limit in Minuten" }), _jsx("input", { inputMode: "numeric", size: 5, value: limit, autoFocus: true, onChange: (e) => setLimit(e.target.value), onKeyDown: (e) => {
                                            if (e.key === "Enter")
                                                void starte();
                                        } })] }), _jsxs("button", { className: "primaer mit-symbol", disabled: startet, onClick: () => void starte(), children: [_jsx(SymbolBild, { name: "uhr" }), "Uhr starten"] })] })), phase === "rechnen" && (_jsxs("div", { className: "probe-rechnen", children: [zeitUm && uhr && (_jsxs("p", { className: "gedaempft", children: [ZEIT_UM_TEXT, " ", uhr.ueberzogen_s > 0 && ueberzogenText(uhr.ueberzogen_s)] })), _jsxs("div", { className: "probe-rechnen-kopf", children: [_jsx("p", { className: "gedaempft klein", children: "Rechne auf Papier. Die Uhr l\u00E4uft." }), pdfDa && hatText && (_jsx("span", { className: "auswahl", role: "group", "aria-label": "Aufgaben ansehen als", children: ["text", "pdf"].map((a) => (_jsx("button", { "aria-pressed": zeigePdf === (a === "pdf"), onClick: () => {
                                                setAls(a);
                                                schreib(ANSICHT_SCHLUESSEL, a);
                                            }, children: a === "pdf" ? "PDF" : "Text" }, a))) }))] }), pdf && !pdfDa && (_jsx(PdfHinweis, { pdf: pdf, fehler: pdfFehler, onOrdner: () => setPdfStandNr((n) => n + 1) })), zeigePdf ? (_jsxs("div", { className: "probe-pdf", children: [_jsx(TeileNebenPdf, { teile: teile, seiten: teilSeiten, onSeite: (seite) => setSprung((s) => ({ seite, nr: (s?.nr ?? 0) + 1 })) }), _jsx(PdfFenster, { datei: pdf.datei, seite: pdf.seite ?? 1, sprung: sprung, onFehler: setPdfFehler })] })) : (_jsx(Aufgabenliste, { pruefung: pruefung, teile: teile }))] })), phase === "nach" && auswertung && (_jsx(_Fragment, { children: brauchtErwartung(auswertung) ? (_jsxs("div", { className: "karte probe-mitte", children: [_jsxs("label", { className: "limit", children: [_jsx("span", { children: "Wie viele Punkte erwartest du?" }), _jsx("input", { ref: erwartungFeld, inputMode: "decimal", size: 5, value: erwartung, onChange: (e) => setErwartung(e.target.value), onKeyDown: (e) => {
                                                if (e.key === "Enter")
                                                    void speichereErwartung();
                                            } }), _jsxs("span", { className: "gedaempft", children: ["von ", zahlText(auswertung.max)] })] }), _jsx("p", { className: "gedaempft hinweis", children: "Das gilt vor der Korrektur, damit der Vergleich ehrlich bleibt." }), _jsx("button", { className: "primaer", onClick: () => void speichereErwartung(), children: "Weiter zur Korrektur" })] })) : (_jsxs("div", { className: auswertung.vollstaendig ? "probe-nach mit-auswertung" : "probe-nach", children: [auswertung.vollstaendig && _jsx(AuswertungBlock, { a: auswertung, onEnde: onEnde }), _jsxs("section", { className: "stapel probe-korrektur", "aria-labelledby": "korrektur-titel", children: [_jsx("h2", { id: "korrektur-titel", children: "Selbstkorrektur" }), _jsx(NichtGewertet, { a: auswertung }), _jsxs("p", { className: "gedaempft hinweis", children: ["Punkte je Teilaufgabe, ", _jsx("kbd", { children: "Tab" }), " springt weiter, ", _jsx("kbd", { children: "Enter" }), " speichert. Erneut speichern korrigiert.", !auswertung.vollstaendig &&
                                                    ` Offen: ${auswertung.offen.join(", ")}.`] }), _jsx("ul", { className: "liste-schlicht korrektur-liste", children: auswertung.teilaufgaben.map((t, i) => (_jsx(KorrekturZeile, { probe: auswertung.probe, teil: t, daten: teile?.find((x) => x.nr === t.nr), mitTutor: mitTutor, vorschlag: vorschlaege.find((v) => v.nr === t.nr) ?? null, eingabe: (el) => {
                                                    punkteFelder.current[i] = el;
                                                }, onGespeichert: () => {
                                                    ladeAuswertung(auswertung.probe).catch(meldeFehler);
                                                    punkteFelder.current[i + 1]?.focus();
                                                } }, t.nr))) })] })] })) })), fehler && _jsx("p", { className: "fehler", children: fehler })] })] }));
}
