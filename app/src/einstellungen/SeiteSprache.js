import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { gemerkteFachwoerter, gemerkterHoerenWeg, merkeFachwoerter, merkeHoerenWeg, modellAbbruch, modellLaden, modellLoeschen, modellWaehlen, spracheStand, stimmeGrenzeSetzen, stimmeKosten, stimmeProbe, } from "../sprache/api";
import { Schalter } from "../design/Schalter";
import { gemerkteRegeln, gemerkterGespraechsweg, merkeGespraechsweg, merkeQuittung, GEMINI_STIMMEN, merkeRegeln, quittungAn, STANDARD_REGELN, } from "../sprache/live";
import "../sprache/sprache.css";
import { budgetAusEingabe } from "../tutor/BudgetEinstellung";
import { GeraeteWahl, TAURI_GERAETE } from "./GeraeteWahl";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";
/** While another mount of this page downloads, the page has no channel and looks now and then. */
const NACHSEHEN_MS = 3000;
const HOEREN_WEGE = [
    { id: "lokal", titel: "Lokal" },
    { id: "elevenlabs", titel: "ElevenLabs (Scribe)" },
];
const GESPRAECHSWEGE = [
    { id: "kette", titel: "Kette" },
    { id: "gemini_live", titel: "Gemini Live" },
];
const GEDULD_WAHL = [
    { id: "ungeduldig", titel: "Ungeduldig" },
    { id: "normal", titel: "Normal" },
    { id: "geduldig", titel: "Geduldig" },
];
const UNTERBRECHEN_WAHL = [
    { id: "leicht", titel: "Leicht" },
    { id: "normal", titel: "Normal" },
    { id: "schwer", titel: "Schwer" },
];
const STIMME_PROBEN = [
    {
        sprache: "de",
        zeile: "Deutsch: Helmut Stieglbauer",
        satz: "Hallo, ich bin deine Lernstimme auf Deutsch.",
    },
    {
        sprache: "en",
        zeile: "Englisch: Michael C. Vincent",
        satz: "Hello, I am your study voice in English.",
    },
];
const KOSTEN_ANBIETER = [
    { id: "elevenlabs", name: "ElevenLabs" },
    { id: "gemini_live", name: "Gemini Live" },
];
function mb(bytes) {
    return `${Math.round(bytes / 1_000_000)} MB`;
}
function formatUsd(usd) {
    return usd.toFixed(2).replace(".", ",");
}
function parseWoerter(text) {
    return text
        .split(",")
        .map((w) => w.trim())
        .filter((w) => w.length > 0);
}
function parseMinuten(text) {
    const t = text.trim();
    if (!/^\d+$/.test(t))
        return null;
    const n = Number(t);
    return n >= 1 && n <= 60 ? n : null;
}
function eingabenAusKosten(k) {
    return Object.fromEntries(KOSTEN_ANBIETER.flatMap((a) => (k[a.id] ? [[a.id, formatUsd(k[a.id].grenze_usd)]] : [])));
}
const TAURI = { stand: spracheStand, laden: modellLaden, abbruch: modellAbbruch, waehlen: modellWaehlen };
const TAURI_STIMME = {
    loeschen: modellLoeschen,
    probe: stimmeProbe,
    kosten: stimmeKosten,
    grenzeSetzen: stimmeGrenzeSetzen,
};
/** Local speech recognition, voices with sample, live mode rules, and voice monthly limits. */
export function SeiteSprache({ api = TAURI, stimme = TAURI_STIMME, geraete = TAURI_GERAETE, }) {
    const { melde } = useGespeichert();
    const [stand, setStand] = useState(null);
    const [gespraech, setGespraech] = useState(gemerkterGespraechsweg);
    const [weg, setWeg] = useState(() => gemerkterHoerenWeg());
    const [fachwoerter, setFachwoerter] = useState(() => gemerkteFachwoerter());
    const [fortschritt, setFortschritt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [probeLaeuft, setProbeLaeuft] = useState(null);
    const [probeFehler, setProbeFehler] = useState({});
    const [anfang] = useState(() => gemerkteRegeln());
    const [geduld, setGeduld] = useState(anfang?.geduld ?? STANDARD_REGELN.geduld);
    const [woerterEingabe, setWoerterEingabe] = useState(() => (anfang?.woerter ?? STANDARD_REGELN.woerter).join(", "));
    const [unterbrechen, setUnterbrechen] = useState(anfang?.unterbrechen ?? STANDARD_REGELN.unterbrechen);
    // "" is Google's default voice.
    const [geminiStimme, setGeminiStimme] = useState(anfang?.gemini_stimme ?? "");
    const [unterbrechenErlaubt, setUnterbrechenErlaubt] = useState(anfang?.unterbrechen_erlaubt ?? STANDARD_REGELN.unterbrechen_erlaubt);
    const [ausNachS, setAusNachS] = useState(() => anfang?.aus_nach_s ?? STANDARD_REGELN.aus_nach_s);
    const [minutenEingabe, setMinutenEingabe] = useState(() => String(Math.max(1, Math.min(60, Math.round((anfang?.aus_nach_s ?? STANDARD_REGELN.aus_nach_s) / 60)))));
    const [liveFehler, setLiveFehler] = useState(null);
    const [quittung, setQuittung] = useState(quittungAn);
    const [kosten, setKosten] = useState(null);
    const [kostenFehler, setKostenFehler] = useState(null);
    const [grenzeEingaben, setGrenzeEingaben] = useState({});
    const [grenzeFehler, setGrenzeFehler] = useState({});
    useEffect(() => {
        let lebt = true;
        const liesStand = () => api.stand().then((s) => lebt && setStand(s), (e) => lebt && setFehler(fehlerText(e)));
        void liesStand();
        const uhr = setInterval(() => void liesStand(), NACHSEHEN_MS);
        return () => {
            lebt = false;
            clearInterval(uhr);
        };
    }, [api]);
    useEffect(() => {
        let lebt = true;
        stimme.kosten().then((k) => {
            if (!lebt)
                return;
            setKosten(k);
            setGrenzeEingaben(eingabenAusKosten(k));
            setKostenFehler(null);
        }, (e) => {
            if (lebt)
                setKostenFehler(fehlerText(e));
        });
        return () => {
            lebt = false;
        };
    }, [stimme]);
    async function waehle(variante) {
        setFehler(null);
        try {
            setStand(await api.waehlen(variante));
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
    }
    async function laden() {
        setFehler(null);
        setFortschritt({ bytes: 0, gesamt: stand?.modell_bytes ?? 0 });
        try {
            await api.laden((bytes, gesamt) => setFortschritt({ bytes, gesamt }));
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setFortschritt(null);
            api.stand().then(setStand, () => { });
        }
    }
    async function loesche(variante) {
        setFehler(null);
        try {
            setStand(await stimme.loeschen(variante));
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
    }
    async function spieleProbe(sprache, satz) {
        setProbeFehler((f) => ({ ...f, [sprache]: undefined }));
        setProbeLaeuft(sprache);
        try {
            await stimme.probe(satz, sprache);
        }
        catch (e) {
            setProbeFehler((f) => ({ ...f, [sprache]: fehlerText(e) }));
        }
        finally {
            setProbeLaeuft((p) => (p === sprache ? null : p));
        }
    }
    function speichereLive(neuGeduld, zeile, minutenText, pruefeMinuten, neuUnterbrechen = unterbrechen, neuErlaubt = unterbrechenErlaubt, neuStimme = geminiStimme) {
        const min = parseMinuten(minutenText);
        if (pruefeMinuten && min === null) {
            setLiveFehler("Bitte ganze Minuten von 1 bis 60 eintragen.");
            return;
        }
        const sek = min !== null ? min * 60 : ausNachS;
        if (min !== null) {
            setAusNachS(sek);
            setLiveFehler(null);
        }
        merkeRegeln({
            geduld: neuGeduld,
            woerter: parseWoerter(zeile),
            aus_nach_s: sek,
            unterbrechen: neuUnterbrechen,
            unterbrechen_erlaubt: neuErlaubt,
            ...(neuStimme ? { gemini_stimme: neuStimme } : {}),
        });
        melde("live-regeln");
    }
    async function speichereGrenze(id) {
        const usd = budgetAusEingabe(grenzeEingaben[id] ?? "");
        if (usd === null) {
            setGrenzeFehler((f) => ({
                ...f,
                [id]: "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.",
            }));
            return;
        }
        const aktuell = kosten?.[id];
        if (aktuell && usd === aktuell.grenze_usd)
            return;
        try {
            const neu = await stimme.grenzeSetzen(id, usd);
            setKosten(neu);
            setGrenzeEingaben(eingabenAusKosten(neu));
            setGrenzeFehler((f) => ({ ...f, [id]: null }));
            melde(`stimme-${id}`);
        }
        catch (e) {
            setGrenzeFehler((f) => ({ ...f, [id]: fehlerText(e) }));
        }
    }
    const laedt = fortschritt !== null || !!stand?.laedt;
    const aktivesModell = stand?.varianten?.find((v) => v.id === stand.variante);
    const vorhandene = stand?.varianten?.filter((v) => v.da) ?? [];
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-sprache-modell", "aria-labelledby": "h-sprache-modell", children: [_jsx("h2", { id: "h-sprache-modell", children: "Spracherkennung" }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "H\u00F6ren auf diesem Ger\u00E4t" }), _jsx("span", { className: "einstellung-beschreibung", children: "Ohne Schl\u00FCssel oder bei Fehler weicht die App auf das lokale Modell aus." })] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "hoeren-weg" }), _jsx("span", { className: "auswahl", role: "group", "aria-label": "H\u00F6ren auf diesem Ger\u00E4t", "data-testid": "sprache-weg-wahl", children: HOEREN_WEGE.map((w) => (_jsx("button", { type: "button", "aria-pressed": weg === w.id, onClick: () => {
                                                setWeg(w.id);
                                                merkeHoerenWeg(w.id);
                                                melde("hoeren-weg");
                                            }, "data-testid": `sprache-weg-${w.id}`, children: w.titel }, w.id))) })] })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Fachw\u00F6rter an die Spracherkennung, +20 % Kosten" }), _jsx("span", { className: "einstellung-beschreibung", children: "Nur bei ElevenLabs: Die Namen der Themen und Lektionen deines Fachs helfen beim H\u00F6ren. ElevenLabs berechnet daf\u00FCr 20 % mehr f\u00FCrs H\u00F6ren. Standard: aus." })] }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: fachwoerter, onWechsel: (an) => {
                                        setFachwoerter(an);
                                        merkeFachwoerter(an);
                                    }, children: _jsx("span", { className: "visuell-verborgen", children: "Fachw\u00F6rter an die Spracherkennung" }) }) })] }), stand && stand.varianten.length > 1 && (_jsx("div", { className: "einstellung", children: _jsx("span", { className: "auswahl sprache-modelle", role: "group", "aria-label": "Sprachmodell ausw\u00E4hlen", "data-testid": "sprache-modell-wahl", children: stand.varianten.map((v) => (_jsxs("button", { type: "button", "aria-pressed": v.id === stand.variante, disabled: laedt, onClick: () => void waehle(v.id), "data-testid": `sprache-variante-${v.id}`, children: [v.titel, " (", v.beschreibung, ")"] }, v.id))) }) })), vorhandene.map((v) => (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: v.titel }), _jsxs("span", { className: "einstellung-beschreibung", children: [mb(v.bytes), " auf diesem Ger\u00E4t"] })] }), _jsx("div", { className: "einstellung-wert", children: _jsx("button", { type: "button", disabled: laedt, onClick: () => void loesche(v.id), "data-testid": `sprache-loeschen-${v.id}`, children: "L\u00F6schen" }) })] }, v.id))), stand === null && !fehler && _jsx("p", { className: "gedaempft", children: "Wird gepr\u00FCft \u2026" }), stand?.modell_da && !laedt && (_jsx("p", { "data-testid": "sprache-bereit", children: "Das Modell ist da. Diktieren und Gedanken sammeln gehen auch ohne Netz." })), stand && !stand.modell_da && !laedt && (_jsxs(_Fragment, { children: [_jsxs("p", { className: "klein gedaempft", children: ["Einmal n\u00F6tig: ", aktivesModell?.titel, ", ", mb(stand.modell_bytes), ", geladen von Hugging Face. Es bleibt auf diesem Ger\u00E4t, im Vault landet es nicht."] }), _jsxs("button", { className: "primaer", "data-testid": "sprache-laden", onClick: () => void laden(), children: ["Modell laden (", mb(stand.modell_bytes), ")"] })] })), laedt && (_jsxs("div", { role: "status", "data-testid": "sprache-laedt", children: [fortschritt ? (fortschritt.bytes <= 0 ? (_jsxs(_Fragment, { children: [_jsx("progress", { className: "sprache-fortschritt", "aria-label": "Verbindung wird hergestellt" }), _jsxs("p", { className: "klein gedaempft", children: ["Verbindung wird hergestellt \u2026 (", mb(fortschritt.gesamt), ")"] })] })) : fortschritt.gesamt > 0 && fortschritt.bytes >= fortschritt.gesamt ? (_jsxs(_Fragment, { children: [_jsx("progress", { className: "sprache-fortschritt", "aria-label": "Modell wird gepr\u00FCft" }), _jsxs("p", { className: "klein gedaempft", children: ["Wird gepr\u00FCft \u2026 (", mb(fortschritt.gesamt), ")"] })] })) : (_jsxs(_Fragment, { children: [_jsx("progress", { className: "sprache-fortschritt", max: fortschritt.gesamt || 1, value: fortschritt.bytes, "aria-label": "Fortschritt des Downloads" }), _jsxs("p", { className: "klein gedaempft", children: [mb(fortschritt.bytes), " von ", mb(fortschritt.gesamt), fortschritt.gesamt > 0 ? ` (${Math.min(99, Math.round((fortschritt.bytes / fortschritt.gesamt) * 100))} %)` : ""] })] }))) : (_jsxs(_Fragment, { children: [_jsx("progress", { className: "sprache-fortschritt", "aria-label": "Das Modell wird geladen" }), _jsx("p", { className: "klein gedaempft", children: "Das Modell wird gerade geladen \u2026" })] })), _jsx("button", { "data-testid": "sprache-abbruch", onClick: () => void api.abbruch(), children: "Abbrechen" })] })), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }))] }), _jsx(GeraeteWahl, { api: geraete }), _jsxs("section", { id: "e-sprache-stimme", "aria-labelledby": "h-sprache-stimme", children: [_jsx("h2", { id: "h-sprache-stimme", children: "Stimme" }), STIMME_PROBEN.map((p) => (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: p.zeile }), probeFehler[p.sprache] && (_jsx("span", { className: "klein fehler", role: "alert", children: probeFehler[p.sprache] }))] }), _jsx("div", { className: "einstellung-wert", children: _jsx("button", { type: "button", disabled: probeLaeuft === p.sprache, onClick: () => void spieleProbe(p.sprache, p.satz), "data-testid": `sprache-probe-${p.sprache}`, children: "Probe" }) })] }, p.sprache))), _jsx("p", { className: "klein gedaempft", children: "Das Tempo richtet sich nach dem Tempo des Whiteboards." })] }), _jsxs("section", { id: "e-sprache-live", "aria-labelledby": "h-sprache-live", children: [_jsx("h2", { id: "h-sprache-live", children: "Live-Modus" }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Gespr\u00E4chsweg" }), gespraech === "gemini_live" && (_jsx("span", { className: "einstellung-beschreibung", "data-testid": "sprache-gemini-live-hinweis", children: "Ersetzt nur das gesprochene Gespr\u00E4ch. Vorbereiten und getippter Tutor bleiben beim eingestellten Modell." }))] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "gespraechsweg" }), _jsx("span", { className: "auswahl", role: "group", "aria-label": "Gespr\u00E4chsweg", "data-testid": "sprache-gespraechsweg-wahl", children: GESPRAECHSWEGE.map((g) => (_jsx("button", { type: "button", "aria-pressed": gespraech === g.id, onClick: () => {
                                                merkeGespraechsweg(g.id);
                                                setGespraech(g.id);
                                                melde("gespraechsweg");
                                            }, "data-testid": `sprache-gespraechsweg-${g.id}`, children: g.titel }, g.id))) })] })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Geduld" }), _jsx("span", { className: "einstellung-beschreibung", children: "Wie lange er wartet, bevor er antwortet" })] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "live-regeln" }), _jsx("span", { className: "auswahl", role: "group", "aria-label": "Geduld im Live-Modus", children: GEDULD_WAHL.map((g) => (_jsx("button", { type: "button", "aria-pressed": geduld === g.id, onClick: () => {
                                                setGeduld(g.id);
                                                speichereLive(g.id, woerterEingabe, minutenEingabe, false);
                                            }, "data-testid": `live-geduld-${g.id}`, children: g.titel }, g.id))) })] })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: "live-gemini-stimme", children: "Stimme (Gemini Live)" }), _jsx("span", { className: "einstellung-beschreibung", children: "Gilt beim n\u00E4chsten Live-Gespr\u00E4ch mit Gemini. Die Kette hat je Sprache nur eine Stimme (oben)." })] }), _jsx("div", { className: "einstellung-wert", children: _jsxs("select", { id: "live-gemini-stimme", value: geminiStimme, onChange: (e) => {
                                        setGeminiStimme(e.target.value);
                                        speichereLive(geduld, woerterEingabe, minutenEingabe, false, unterbrechen, unterbrechenErlaubt, e.target.value);
                                    }, "data-testid": "live-gemini-stimme", children: [_jsx("option", { value: "", children: "Standard von Google" }), GEMINI_STIMMEN.map((n) => (_jsx("option", { value: n, children: n }, n)))] }) })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Unterbrechen erlaubt" }), _jsx("span", { className: "einstellung-beschreibung", children: "Wenn aus, ignoriert das Mikrofon dich, solange der Tutor spricht" })] }), _jsx("div", { className: "einstellung-wert zeile-knoepfe", children: _jsx("span", { className: "auswahl", role: "group", "aria-label": "Unterbrechen erlaubt im Live-Modus", children: [
                                        { id: true, titel: "An", testId: "an" },
                                        { id: false, titel: "Aus", testId: "aus" },
                                    ].map((w) => (_jsx("button", { type: "button", "aria-pressed": unterbrechenErlaubt === w.id, onClick: () => {
                                            setUnterbrechenErlaubt(w.id);
                                            speichereLive(geduld, woerterEingabe, minutenEingabe, false, unterbrechen, w.id);
                                        }, "data-testid": `live-unterbrechen-erlaubt-${w.testId}`, children: w.titel }, w.testId))) }) })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Unterbrechen" }), _jsx("span", { className: "einstellung-beschreibung", children: "Wie laut und lang du reden musst, damit er still ist" })] }), _jsx("div", { className: "einstellung-wert zeile-knoepfe", children: _jsx("span", { className: "auswahl", role: "group", "aria-label": "Unterbrechen im Live-Modus", children: UNTERBRECHEN_WAHL.map((u) => (_jsx("button", { type: "button", "aria-pressed": unterbrechen === u.id, onClick: () => {
                                            setUnterbrechen(u.id);
                                            speichereLive(geduld, woerterEingabe, minutenEingabe, false, u.id);
                                        }, "data-testid": `live-unterbrechen-${u.id}`, children: u.titel }, u.id))) }) })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: "live-woerter", children: "L\u00E4nger warten nach" }), _jsx("span", { className: "einstellung-beschreibung", children: "W\u00F6rter am Satzende, durch Kommas getrennt" })] }), _jsx("div", { className: "einstellung-wert", children: _jsx("input", { id: "live-woerter", type: "text", autoComplete: "off", value: woerterEingabe, onChange: (e) => setWoerterEingabe(e.target.value), onBlur: () => speichereLive(geduld, woerterEingabe, minutenEingabe, false), onKeyDown: (e) => e.key === "Enter" && speichereLive(geduld, woerterEingabe, minutenEingabe, false), "data-testid": "live-woerter" }) })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: "live-aus-nach", children: "Aus nach Stille" }), _jsx("span", { className: "einstellung-beschreibung", children: "Ganze Minuten von 1 bis 60" }), liveFehler && (_jsx("span", { className: "klein fehler", role: "alert", children: liveFehler }))] }), _jsx("div", { className: "einstellung-wert", children: _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: "live-aus-nach", inputMode: "numeric", autoComplete: "off", value: minutenEingabe, onChange: (e) => {
                                                setMinutenEingabe(e.target.value);
                                                setLiveFehler(null);
                                            }, onBlur: () => speichereLive(geduld, woerterEingabe, minutenEingabe, true), onKeyDown: (e) => e.key === "Enter" && speichereLive(geduld, woerterEingabe, minutenEingabe, true), "data-testid": "live-aus-nach" }), _jsx("span", { className: "gedaempft", children: "min" })] }) })] }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Kurze R\u00FCckmeldung beim Nachdenken" }), _jsx("span", { className: "einstellung-beschreibung", children: "Sagt \u201EMhm, okay.\u201C oder \u00C4hnliches, wenn die Antwort auf sich warten l\u00E4sst" })] }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: quittung, onWechsel: (an) => {
                                        setQuittung(an);
                                        merkeQuittung(an);
                                    }, children: _jsx("span", { className: "visuell-verborgen", children: "Kurze R\u00FCckmeldung beim Nachdenken" }) }) })] })] }), _jsxs("section", { id: "e-sprache-kosten", "aria-labelledby": "h-sprache-kosten", children: [_jsx("h2", { id: "h-sprache-kosten", children: "Guthaben und Kosten" }), kosten === null && !kostenFehler && _jsx("p", { className: "gedaempft", children: "Wird gepr\u00FCft \u2026" }), kostenFehler && (_jsx("p", { className: "klein fehler", role: "alert", children: kostenFehler })), kosten &&
                        KOSTEN_ANBIETER.map(({ id, name }) => {
                            const standAnbieter = kosten[id];
                            if (!standAnbieter)
                                return null;
                            return (_jsxs("div", { className: "einstellung", "data-testid": `stimme-kosten-${id}`, children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: `stimme-grenze-${id}`, children: name }), _jsx("span", { className: "einstellung-beschreibung", children: `diesen Monat ${formatUsd(standAnbieter.ausgegeben_usd)} $` }), grenzeFehler[id] && (_jsx("span", { className: "klein fehler", role: "alert", children: grenzeFehler[id] }))] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: `stimme-${id}` }), _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: `stimme-grenze-${id}`, inputMode: "decimal", autoComplete: "off", value: grenzeEingaben[id] ?? "", onChange: (e) => {
                                                            setGrenzeEingaben((g) => ({ ...g, [id]: e.target.value }));
                                                            setGrenzeFehler((f) => ({ ...f, [id]: null }));
                                                        }, onBlur: () => void speichereGrenze(id), onKeyDown: (e) => e.key === "Enter" && void speichereGrenze(id), "data-testid": `stimme-grenze-${id}` }), _jsx("span", { className: "gedaempft", children: "$" })] })] })] }, id));
                        })] }), _jsxs("section", { id: "e-sprache-nutzen", "aria-labelledby": "h-sprache-nutzen", children: [_jsx("h2", { id: "h-sprache-nutzen", children: "So sprichst du" }), _jsxs("ul", { className: "stapel", children: [_jsxs("li", { children: [_jsx("kbd", { children: "Alt+D" }), " in einem Textfeld oder der Mikrofon-Knopf daneben: Der Text kommt an die Cursor-Stelle und bleibt bearbeitbar."] }), _jsxs("li", { children: [_jsx("kbd", { children: "Alt+G" }), " \u00FCberall in der App: kurz reden, noch einmal ", _jsx("kbd", { children: "Alt+G" }), ", und der Gedanke liegt in den Notizen unter \u201EGedanken\u201C. In einer Lektion merkt er sich Fach und Thema, \u00E4ndern kannst du das an der Notiz."] }), _jsxs("li", { children: [_jsx("kbd", { children: "Esc" }), " verwirft die laufende Aufnahme."] })] })] }), _jsxs("section", { id: "e-sprache-daten", "aria-labelledby": "h-sprache-daten", children: [_jsx("h2", { id: "h-sprache-daten", children: "Deine Stimme" }), _jsxs("p", { className: "klein gedaempft", children: [weg === "elevenlabs"
                                ? "Mit Scribe geht deine Sprache übers Netz an ElevenLabs und wird dort erkannt."
                                : "Die Erkennung läuft auf diesem Gerät, es geht keine Sprache ins Netz.", " ", "Die Aufnahme liegt hier nur im Arbeitsspeicher und ist weg, sobald der Text da ist. Gespeichert wird nur der Text."] })] })] }));
}
