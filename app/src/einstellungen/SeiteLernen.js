import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { kartenGrenzenLesen, kartenGrenzenSetzen, lernzeitHeute, pomodoroLesen, pomodoroSetzen, tagesgrenzeLesen, tagesgrenzeSetzen, } from "./befehle";
import { fehlerText, grenzeAusEingabe, lernzeitAnteil, lernzeitText } from "./meldungen";
/** Today's learning time, quiet: a sentence and a thin bar, no alarm colors. */
export function LernzeitAnzeige({ l }) {
    const anteil = lernzeitAnteil(l);
    return (_jsxs("div", { className: "lernzeit", "data-testid": "lernzeit-heute", children: [_jsxs("span", { className: "lernzeit-text", children: [lernzeitText(l), l.erreicht && _jsx("span", { className: "gedaempft", children: " \u00B7 Obergrenze erreicht, Zeit f\u00FCr eine Pause" })] }), anteil !== null && (_jsx("span", { className: "lernzeit-balken", role: "meter", "aria-label": "Lernzeit heute", "aria-valuemin": 0, "aria-valuemax": l.grenze_min ?? 0, "aria-valuenow": Math.min(l.minuten, l.grenze_min ?? 0), children: _jsx("i", { style: { width: `${Math.round(anteil * 100)}%` } }) }))] }));
}
/** Daily limit in minutes (empty = none) and today's learning time beside it. */
export function Tagesgrenze() {
    const [gespeichert, setGespeichert] = useState(undefined);
    const [eingabe, setEingabe] = useState("");
    const [heute, setHeute] = useState("laedt");
    const [meldung, setMeldung] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    useEffect(() => {
        let aktiv = true;
        tagesgrenzeLesen().then((g) => {
            if (!aktiv)
                return;
            setGespeichert(g);
            setEingabe(g === null ? "" : String(g));
        }, (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }));
        lernzeitHeute().then((l) => aktiv && setHeute(l), () => aktiv && setHeute("fehlt"));
        return () => {
            aktiv = false;
        };
    }, []);
    const geprueft = grenzeAusEingabe(eingabe);
    const geaendert = "minuten" in geprueft && gespeichert !== undefined && geprueft.minuten !== gespeichert;
    async function speichere(e) {
        e.preventDefault();
        if (!("minuten" in geprueft)) {
            setMeldung({ text: geprueft.fehler, fehler: true });
            return;
        }
        setLaeuft(true);
        try {
            await tagesgrenzeSetzen(geprueft.minuten);
            setGespeichert(geprueft.minuten);
            setMeldung({ text: geprueft.minuten === null ? "Keine Obergrenze mehr." : "Gespeichert.", fehler: false });
            setHeute(await lernzeitHeute().catch(() => "fehlt"));
        }
        catch (err) {
            setMeldung({ text: fehlerText(err), fehler: true });
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs(_Fragment, { children: [_jsxs("form", { className: "einstellung", onSubmit: (e) => void speichere(e), children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Tagesobergrenze", text: "Minuten Lernzeit pro Tag, f\u00FCr alle Ger\u00E4te (steht im Vault). \u201EHeute\u201C sagt erst etwas, wenn du sie erreichst. Leer lassen f\u00FCr keine Grenze.", children: _jsx("label", { className: "einstellung-name", htmlFor: "tagesgrenze", children: "Tagesobergrenze" }) }) }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: "tagesgrenze", inputMode: "numeric", autoComplete: "off", placeholder: "keine", value: eingabe, disabled: gespeichert === undefined, "aria-invalid": "fehler" in geprueft, "aria-describedby": "tagesgrenze-meldung", onChange: (e) => {
                                            setEingabe(e.target.value);
                                            setMeldung(null);
                                        } }), _jsx("span", { className: "gedaempft", children: "min" })] }), _jsx("button", { type: "submit", disabled: !geaendert || laeuft, children: "Speichern" })] })] }), _jsx("p", { id: "tagesgrenze-meldung", className: meldung?.fehler ? "klein fehler" : "klein gedaempft", "aria-live": "polite", children: meldung?.text ?? ("fehler" in geprueft ? geprueft.fehler : "") }), heute === "laedt" ? (_jsx("p", { className: "klein gedaempft", children: "Lernzeit von heute wird gelesen \u2026" })) : heute === "fehlt" ? (_jsx("p", { className: "klein gedaempft", children: "Die Lernzeit von heute lie\u00DF sich nicht lesen." })) : (_jsx(LernzeitAnzeige, { l: heute }))] }));
}
/** Length of work and break; saved on leaving a field, for all devices. */
export function PausenEinstellung() {
    const [l, setL] = useState(null);
    const [an, setAn] = useState(true);
    const [arbeit, setArbeit] = useState("");
    const [pause, setPause] = useState("");
    const [meldung, setMeldung] = useState(null);
    const lRef = useRef(null);
    lRef.current = l;
    const anRef = useRef(an);
    anRef.current = an;
    const arbeitRef = useRef(arbeit);
    arbeitRef.current = arbeit;
    const pauseRef = useRef(pause);
    pauseRef.current = pause;
    const kette = useRef(Promise.resolve());
    useEffect(() => {
        let aktiv = true;
        pomodoroLesen().then((w) => {
            if (!aktiv)
                return;
            setL(w);
            lRef.current = w;
            setAn(w.an);
            anRef.current = w.an;
            setArbeit(String(w.arbeit_min));
            arbeitRef.current = String(w.arbeit_min);
            setPause(String(w.pause_min));
            pauseRef.current = String(w.pause_min);
        }, (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }));
        return () => {
            aktiv = false;
        };
    }, []);
    function speichere(neuAn) {
        const naechste = kette.current.catch(() => { }).then(async () => {
            const basis = lRef.current;
            if (!basis)
                return;
            const a = Number(arbeitRef.current);
            const p = Number(pauseRef.current);
            if (!arbeitRef.current.trim() ||
                !pauseRef.current.trim() ||
                !Number.isInteger(a) ||
                !Number.isInteger(p) ||
                a < 1 ||
                a > 240 ||
                p < 1 ||
                p > 60) {
                setMeldung({
                    text: "Bitte ganze Minuten eintragen: Arbeit 1 bis 240, Pause 1 bis 60.",
                    fehler: true,
                });
                return;
            }
            const zielAn = neuAn ?? anRef.current;
            if (zielAn === basis.an && a === basis.arbeit_min && p === basis.pause_min)
                return;
            if (neuAn !== undefined) {
                anRef.current = neuAn;
                setAn(neuAn);
            }
            try {
                const neu = { an: zielAn, arbeit_min: a, pause_min: p };
                await pomodoroSetzen(neu);
                lRef.current = neu;
                setL(neu);
                setMeldung({
                    text: neuAn !== undefined
                        ? neuAn
                            ? "Pausen eingeschaltet."
                            : "Pausen ausgeschaltet."
                        : "Gespeichert.",
                    fehler: false,
                });
            }
            catch (err) {
                if (neuAn !== undefined) {
                    anRef.current = basis.an;
                    setAn(basis.an);
                }
                setMeldung({ text: fehlerText(err), fehler: true });
            }
        });
        kette.current = naechste;
        return naechste;
    }
    return (_jsxs("div", { className: "stapel", "data-testid": "pausen", children: [_jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Pausen", text: "Erinnert regelm\u00E4\u00DFig an eine Pause. Die Uhr z\u00E4hlt nur echte Lernzeit in einer Lektion, einer Runde Karten oder beim Tutor, und nie in der Probepr\u00FCfung.", children: _jsx("span", { className: "einstellung-name", children: "Pausen" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: an, disabled: !l, onWechsel: (w) => void speichere(w), children: "Pausen" }) })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Lernen bis zur Pause", text: "Minuten echter Lernzeit. Die Uhr l\u00E4uft nur in einer Lektion, einer Runde Karten oder beim Tutor, und nie in der Probepr\u00FCfung.", children: _jsx("label", { className: "einstellung-name", htmlFor: "pomodoro-arbeit", children: "Lernen bis zur Pause" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: "pomodoro-arbeit", inputMode: "numeric", autoComplete: "off", value: arbeit, disabled: !l, onChange: (e) => {
                                        setArbeit(e.target.value);
                                        arbeitRef.current = e.target.value;
                                    }, onBlur: () => void speichere() }), _jsx("span", { className: "gedaempft", children: "min" })] }) })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "L\u00E4nge der Pause", text: "\u00DCberspringen geht jederzeit mit einem Klick oder Esc.", children: _jsx("label", { className: "einstellung-name", htmlFor: "pomodoro-pause", children: "L\u00E4nge der Pause" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: "pomodoro-pause", inputMode: "numeric", autoComplete: "off", value: pause, disabled: !l, onChange: (e) => {
                                        setPause(e.target.value);
                                        pauseRef.current = e.target.value;
                                    }, onBlur: () => void speichere() }), _jsx("span", { className: "gedaempft", children: "min" })] }) })] }), meldung && (_jsx("p", { className: meldung.fehler ? "fehler klein" : "klein gedaempft", role: "status", children: meldung.text }))] }));
}
/** Limits of the daily round of cards; saved on leaving a field, for all devices. */
export function KartenGrenzenEinstellung() {
    const [g, setG] = useState(null);
    const [minuten, setMinuten] = useState("");
    const [neue, setNeue] = useState("");
    const [mcRichtig, setMcRichtig] = useState("");
    const [meldung, setMeldung] = useState(null);
    useEffect(() => {
        let aktiv = true;
        kartenGrenzenLesen().then((w) => {
            if (!aktiv)
                return;
            setG(w);
            setMinuten(String(w.minuten));
            setNeue(String(w.neue));
            setMcRichtig(String(w.mc_richtig));
        }, (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }));
        return () => {
            aktiv = false;
        };
    }, []);
    async function speichere() {
        if (!g)
            return;
        // Number("") is 0, and 0 new cards is allowed: an empty field must not save it.
        const zahl = (s) => (s.trim() === "" ? NaN : Number(s));
        const m = zahl(minuten);
        const n = zahl(neue);
        const r = zahl(mcRichtig);
        if (!Number.isInteger(m) || !Number.isInteger(n) || !Number.isInteger(r) || m < 1 || n < 0 || r < 1) {
            setMeldung({
                text: "Bitte ganze Zahlen eintragen: mindestens 1 Minute, neue Karten ab 0, mindestens 1 richtige Antwort.",
                fehler: true,
            });
            return;
        }
        if (m === g.minuten && n === g.neue && r === g.mc_richtig)
            return;
        try {
            const neu = { minuten: m, neue: n, mc_richtig: r };
            await kartenGrenzenSetzen(neu);
            setG(neu);
            setMeldung({ text: "Gespeichert.", fehler: false });
        }
        catch (err) {
            setMeldung({ text: fehlerText(err), fehler: true });
        }
    }
    return (_jsxs("div", { className: "stapel", "data-testid": "karten-grenzen", children: [_jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Karten: Minuten pro Tag", text: "So viel Zeit plant die Wiederholungs-Runde h\u00F6chstens ein.", children: _jsx("label", { className: "einstellung-name", htmlFor: "karten-minuten", children: "Karten: Minuten pro Tag" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsx("span", { className: "minuten-feld", children: _jsx("input", { id: "karten-minuten", inputMode: "numeric", autoComplete: "off", value: minuten, disabled: !g, onChange: (e) => setMinuten(e.target.value), onBlur: () => void speichere() }) }) })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Neue Karten pro Tag", text: "0 pausiert neue Karten, f\u00E4llige kommen weiter.", children: _jsx("label", { className: "einstellung-name", htmlFor: "karten-neue", children: "Neue Karten pro Tag" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsx("span", { className: "minuten-feld", children: _jsx("input", { id: "karten-neue", inputMode: "numeric", autoComplete: "off", value: neue, disabled: !g, onChange: (e) => setNeue(e.target.value), onBlur: () => void speichere() }) }) })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Richtige Antworten bis zur freien Abfrage", text: "Karten, die du selbst k\u00F6nnen sollst, kommen zuerst als Multiple Choice. Nach so vielen richtigen Antworten in Folge kommen sie ohne Optionen.", children: _jsx("label", { className: "einstellung-name", htmlFor: "karten-mc-richtig", children: "Richtige Antworten bis zur freien Abfrage" }) }) }), _jsx("div", { className: "einstellung-wert", children: _jsx("span", { className: "minuten-feld", children: _jsx("input", { id: "karten-mc-richtig", inputMode: "numeric", autoComplete: "off", value: mcRichtig, disabled: !g, onChange: (e) => setMcRichtig(e.target.value), onBlur: () => void speichere() }) }) })] }), meldung && (_jsx("p", { className: meldung.fehler ? "fehler klein" : "klein gedaempft", role: "status", children: meldung.text }))] }));
}
