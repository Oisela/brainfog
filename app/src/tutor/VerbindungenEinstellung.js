import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { linkOeffnen } from "../link/oeffnen";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { budgetAusEingabe } from "./BudgetEinstellung";
import { zeitraumText } from "./gefuehrt/BudgetLink";
import { Modellwahl } from "./frei/modellwahl.platz";
import { freiSteuerung } from "./frei/steuerung";
import { VerbindungTesten } from "./VerbindungTesten";
import { neueVerbindung, nutzer, ohne, standardVerbindung, STANDARD_KONTO, tauriVerbindungenApi, VERBINDUNGEN_GEAENDERT, } from "./verbindungen";
const STANDARD_HILFE = "Korrektur, KI-Probeprüfung, Blatt-Lesen und das Tutor-Panel in der Lektion nutzen immer den Schlüssel dieser Verbindung.";
/** "Opus 5.5" for "claude-opus-5-5"; an id this build does not know stays as it is. */
function modellName(art, id) {
    return art?.modelle.find((m) => m.id === id)?.name.replace(/^Claude /, "") ?? id;
}
const ART_NAMEN = {
    "anthropic-api": "Anthropic-API",
    "openai-api": "ChatGPT-API",
    "openai-abo": "ChatGPT-Abo",
    "google-api": "Gemini-API",
    "claude-abo": "Claude-Abo",
    elevenlabs: "ElevenLabs",
};
const artName = (art) => ART_NAMEN[art] ?? art;
/** Where each kind that needs a key hands one out, so nobody has to search for it (#1327). */
export const SCHLUESSEL_SEITEN = {
    "anthropic-api": "https://console.anthropic.com/settings/keys",
    "openai-api": "https://platform.openai.com/api-keys",
    "google-api": "https://aistudio.google.com/apikey",
    elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
};
const keyPlatzhalter = (art) => art === "anthropic-api" ? "sk-ant-…" : art === "openai-api" ? "sk-…" : "API-Schlüssel";
/**
 * Settings › Verbindungen: the ways to a model on this device as a list, and which tutor takes
 * which. Every change is stored at once and says so at its row; keys go straight to the keychain
 * and never come back.
 */
/** The panel turns grey or ready with its connection, and the hint at the top checks again. */
function geaendert() {
    void freiSteuerung.lade();
    window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
}
export function VerbindungenEinstellung({ api = tauriVerbindungenApi }) {
    const [stand, setStand] = useState(null);
    const [zeile, setZeile] = useState(null);
    const [offen, setOffen] = useState(null);
    const [budget, setBudget] = useState(null);
    const { melde } = useGespeichert();
    useEffect(() => {
        let aktiv = true;
        api.lesen().then((s) => aktiv && setStand(s), (e) => aktiv && setZeile({ text: String(e), fehler: true }));
        // Without a vault there is no budget; the rows then simply show none.
        api.budget().then((b) => aktiv && setBudget(b), () => { });
        return () => {
            aktiv = false;
        };
    }, [api]);
    if (!stand) {
        return zeile ? _jsx("p", { className: "fehler klein", children: zeile.text }) : _jsx("p", { className: "gedaempft klein", children: "Verbindungen werden gelesen \u2026" });
    }
    if (stand.kaputt) {
        return (_jsx(Kaputt, { grund: stand.kaputt, onNeu: async () => {
                const name = await api.neuAnlegen();
                setStand(await api.lesen());
                melde("v-liste");
                setZeile({ text: `Neu angelegt. Die alte Datei liegt daneben als ${name}.`, fehler: false });
                geaendert();
            } }));
    }
    const { daten, arten } = stand;
    const standard = standardVerbindung(daten);
    async function speichere(neu, wo) {
        try {
            await api.speichern(neu);
            setStand((s) => s && { ...s, daten: neu });
            setZeile(null);
            melde(wo);
            geaendert();
            return true;
        }
        catch (e) {
            setZeile({ text: String(e), fehler: true });
            return false;
        }
    }
    const aendere = (v) => void speichere({ ...daten, verbindungen: daten.verbindungen.map((x) => (x.id === v.id ? v : x)) }, `v-${v.id}`);
    // The error goes back to the row, next to the key field: under the list it is out of sight.
    async function schluessel(id, key) {
        try {
            await (key === null ? api.keyEntfernen(id) : api.keySetzen(id, key));
            setStand((s) => s && { ...s, schluessel_da: { ...s.schluessel_da, [id]: key !== null } });
            setZeile(null);
            melde(`v-${id}`);
            geaendert();
            return null;
        }
        catch (e) {
            return String(e);
        }
    }
    async function grenze(id, usd) {
        try {
            setBudget(await api.grenzeSetzen(id, usd));
            setZeile(null);
            melde(`v-${id}`);
        }
        catch (e) {
            setZeile({ text: String(e), fehler: true });
        }
    }
    const tutor = (welcher, wert) => void speichere({ ...daten, tutoren: { ...daten.tutoren, [welcher]: wert || undefined } }, `z-${welcher}`);
    const artVon = (v) => arten.find((a) => a.art === v.art) ?? null;
    const optionen = daten.verbindungen
        .filter((v) => {
        const a = artVon(v);
        return !a || a.modelle.length > 0;
    })
        .map((v) => (_jsx("option", { value: v.id, disabled: !artVon(v), children: `${v.name} (${modellName(artVon(v), v.modelle.normal)})` }, v.id)));
    return (_jsxs(_Fragment, { children: [_jsxs("section", { className: "breit", "aria-labelledby": "h-verbindungen", "data-testid": "verbindungen", children: [_jsx("h2", { id: "h-verbindungen", children: _jsx(Hilfe, { name: "Deine Verbindungen", text: "Je Zeile ein Weg zu einem Modell, etwa ein API-Schl\u00FCssel oder ein Abo. Ein Klick \u00F6ffnet Name, Modelle und Schl\u00FCssel. Gilt nur auf diesem Ger\u00E4t.", children: "Deine Verbindungen" }) }), daten.verbindungen.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Noch keine Verbindung. Leg eine an, dann kann der Tutor antworten." })) : (_jsx("ul", { className: "vliste", children: daten.verbindungen.map((v) => (_jsx(VerbindungZeile, { v: v, art: artVon(v), istStandard: v === standard, nutzung: nutzer(daten, v.id), schluesselDa: stand.schluessel_da[v.id], aboAngemeldet: stand.abo_angemeldet === true, api: api, offen: offen === v.id, onOffen: () => setOffen(offen === v.id ? null : v.id), onAendere: aendere, onLoesche: () => {
                                setOffen(null);
                                void speichere(ohne(daten, v.id), "v-liste");
                            }, onSchluessel: (k) => schluessel(v.id, k), budget: budget, onGrenze: (usd) => void grenze(v.id, usd) }, v.id))) })), _jsx(NeueVerbindung, { arten: arten, vorhanden: daten.verbindungen, onAnlegen: async (v) => {
                            if (await speichere({ ...daten, verbindungen: [...daten.verbindungen, v] }, "v-liste"))
                                setOffen(v.id);
                        } }), zeile && (_jsx("p", { className: zeile.fehler ? "fehler klein" : "gedaempft klein", role: "status", children: zeile.text }))] }), _jsxs("section", { "aria-labelledby": "h-zuordnung", "data-testid": "zuordnung", children: [_jsx("h2", { id: "h-zuordnung", children: "Wer nutzt welche Verbindung" }), _jsx(Zeile, { name: "Freier Tutor", hilfe: "Das Gespr\u00E4ch neben dem Stoff.", children: _jsxs("span", { className: "zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "z-frei" }), _jsxs("select", { "aria-label": "Verbindung des freien Tutors", value: daten.tutoren.frei ?? "", onChange: (e) => tutor("frei", e.target.value), children: [!daten.tutoren.frei && _jsx("option", { value: "", children: "Keine" }), optionen] })] }) }), _jsx(Zeile, { name: "Gef\u00FChrter Tutor", hilfe: "Sitzungen mit Plan. Eine neue Sitzung bietet \u201Enormal\u201C (vorgew\u00E4hlt) und \u201Eschnell\u201C an.", children: _jsxs("span", { className: "zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "z-gefuehrt" }), _jsxs("select", { "aria-label": "Verbindung des gef\u00FChrten Tutors", value: daten.tutoren.gefuehrt ?? "", onChange: (e) => tutor("gefuehrt", e.target.value), children: [_jsx("option", { value: "", children: "Wie der freie Tutor" }), optionen] })] }) }), _jsxs(Zeile, { name: "Modell und Denkstufe", hilfe: "F\u00FCr das Gespr\u00E4ch und f\u00FCr die Vorbereitung von Lektionen und \u00DCbungen, auf jeder Verbindung. St\u00E4rker ist gr\u00FCndlicher und langsamer. Den gef\u00FChrten Tutor w\u00E4hlst du je Sitzung.", children: [_jsx(Modellwahl, { onGeaendert: () => {
                                    api.lesen().then((s) => setStand(s), () => { });
                                    melde("z-modell");
                                    window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
                                } }, `${daten.tutoren.frei}|${daten.tutoren.vorbereiten}|${daten.verbindungen.length}`), _jsx(GespeichertMarke, { zeile: "z-modell" })] }), _jsx(Zeile, { name: "Korrektur, Probepr\u00FCfung, Blatt, Lektion", hilfe: STANDARD_HILFE, children: _jsx("span", { className: standard ? undefined : "gedaempft", "data-testid": "standard-verbindung", children: standard ? standard.name : "Keine Standard-API-Verbindung" }) })] })] }));
}
/** The one way back from a file this version cannot read. */
function Kaputt({ grund, onNeu }) {
    const [fehler, setFehler] = useState(null);
    return (_jsxs("section", { className: "breit", "aria-labelledby": "h-verbindungen", "data-testid": "verbindungen-kaputt", children: [_jsx("h2", { id: "h-verbindungen", children: "Deine Verbindungen" }), _jsx("p", { children: _jsx(Hilfe, { name: "Was genau", text: grund, children: "Die Datei mit deinen Verbindungen l\u00E4sst sich nicht lesen. Bis sie neu angelegt ist, bleiben die Tutoren still." }) }), _jsx("p", { className: "zeile-knoepfe", children: _jsx("button", { type: "button", className: "primaer", onClick: () => onNeu().catch((e) => setFehler(String(e))), children: "Verbindungen neu anlegen" }) }), _jsx("p", { className: "gedaempft klein", children: "Die alte Datei bleibt als verbindungen.kaputt-\u2039Datum\u203A.json daneben liegen, deine Schl\u00FCssel bleiben im Schl\u00FCsselbund." }), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
function ModellWahl({ id, art, wert, onWahl }) {
    return (_jsxs("select", { id: id, value: wert, onChange: (e) => onWahl(e.target.value), children: [!art.modelle.some((m) => m.id === wert) && _jsx("option", { value: wert, children: wert }), art.modelle.map((m) => (_jsx("option", { value: m.id, children: `${m.name} (${m.hinweis})` }, m.id)))] }));
}
function VerbindungZeile({ v, art, istStandard, nutzung, schluesselDa, aboAngemeldet, api, offen, onOffen, onAendere, onLoesche, onSchluessel, budget, onGrenze, }) {
    const [name, setName] = useState(v.name);
    const [key, setKey] = useState("");
    const [keyFehler, setKeyFehler] = useState(null);
    const [keyLaeuft, setKeyLaeuft] = useState(false);
    const [frage, setFrage] = useState(false);
    const keyFeld = useRef(null);
    const loeschen = useRef(null);
    const p = `v-${v.id}`;
    async function keyAktion(wert) {
        if (keyLaeuft)
            return;
        setKeyLaeuft(true);
        try {
            const fehler = await onSchluessel(wert);
            setKeyFehler(fehler);
            if (!fehler) {
                if (wert !== null)
                    setKey("");
                // Removing unmounts the focused "Entfernen" button; keep focus in the field so Ctrl+V works at once.
                else
                    keyFeld.current?.focus();
            }
        }
        finally {
            setKeyLaeuft(false);
        }
    }
    function umbenennen() {
        const n = name.trim();
        if (n && n !== v.name)
            onAendere({ ...v, name: n });
        else
            setName(v.name);
    }
    const eigene = budget?.budget_je_verbindung[v.id];
    // Costs per call: a connection with a key. Others (a subscription) have nothing to count.
    const verbrauch = !v.schluessel
        ? art && "kein Budget nötig"
        : budget &&
            `${(budget.ausgegeben_je_verbindung[v.id] ?? 0).toFixed(2)} $${eigene === undefined ? "" : ` von ${eigene.toFixed(2)} $`}${zeitraumText(budget.zeitraum)}`;
    const zustand = !art
        ? { klasse: "status-fehler", wort: "nicht in diesem Build" }
        : v.schluessel && schluesselDa !== true
            ? { klasse: "status-offen", wort: schluesselDa === undefined ? "Schlüssel ungeprüft" : "Schlüssel fehlt" }
            : art.art === "claude-abo" && !aboAngemeldet
                ? { klasse: "status-offen", wort: "nicht angemeldet" }
                : { klasse: "status-geloest", wort: "bereit" };
    const hatModelle = art ? art.modelle.length > 0 : Boolean(v.modelle.normal || v.modelle.schnell);
    return (_jsxs("li", { "data-testid": `verbindung-${v.id}`, children: [_jsxs("button", { type: "button", className: "vzeile", "aria-expanded": offen, "aria-controls": `${p}-detail`, onClick: onOffen, children: [_jsx("b", { children: v.name }), _jsx("span", { className: "gedaempft", children: artName(v.art) }), hatModelle && _jsx("span", { className: "gedaempft", children: `${modellName(art, v.modelle.normal)} · schnell ${modellName(art, v.modelle.schnell)}` }), _jsx("span", { className: "gedaempft", children: nutzung }), verbrauch && _jsx("span", { className: "gedaempft", children: verbrauch }), _jsxs("span", { className: "vzeile-marken", children: [istStandard && _jsx("span", { className: "vmarke", children: "Standard" }), _jsx("span", { className: `status ${zustand.klasse}`, children: zustand.wort })] })] }), offen && (_jsxs("div", { className: "vdetail", id: `${p}-detail`, children: [_jsx("label", { htmlFor: `${p}-name`, children: "Name" }), _jsxs("span", { className: "vdetail-wert", children: [_jsx("input", { id: `${p}-name`, value: name, onChange: (e) => setName(e.target.value), onBlur: umbenennen, onKeyDown: (e) => e.key === "Enter" && umbenennen() }), _jsx(GespeichertMarke, { zeile: p })] }), !art && _jsx("p", { className: "voll gedaempft klein", children: "Diese Fassung der App kann diese Art nicht nutzen: nicht eingebaut oder neuer als die App. Die Verbindung bleibt stehen, ist aber nicht w\u00E4hlbar." }), art && art.modelle.length > 0 && (_jsxs(_Fragment, { children: [_jsx("label", { htmlFor: `${p}-normal`, children: "Modell normal" }), _jsx(ModellWahl, { id: `${p}-normal`, art: art, wert: v.modelle.normal, onWahl: (m) => onAendere({ ...v, modelle: { ...v.modelle, normal: m } }) }), _jsx("label", { htmlFor: `${p}-schnell`, children: "Modell schnell" }), _jsx(ModellWahl, { id: `${p}-schnell`, art: art, wert: v.modelle.schnell, onWahl: (m) => onAendere({ ...v, modelle: { ...v.modelle, schnell: m } }) })] })), v.schluessel && (_jsxs(_Fragment, { children: [_jsx("label", { htmlFor: `${p}-key`, children: "Schl\u00FCssel" }), _jsxs("form", { className: "vdetail-wert", onSubmit: (e) => {
                                    e.preventDefault();
                                    if (!key.trim())
                                        return;
                                    void keyAktion(key);
                                }, children: [_jsx("input", { ref: keyFeld, id: `${p}-key`, className: "key-feld", type: "password", autoComplete: "off", spellCheck: false, placeholder: schluesselDa ? "liegt im Schlüsselbund, wird nie angezeigt" : keyPlatzhalter(v.art), value: key, onChange: (e) => setKey(e.target.value) }), _jsx("button", { type: "submit", disabled: keyLaeuft || !key.trim(), children: schluesselDa ? "Ersetzen" : "Hinterlegen" }), schluesselDa !== false && (_jsx("button", { type: "button", disabled: keyLaeuft, onClick: () => void keyAktion(null), children: "Entfernen" }))] }), keyFehler && (_jsx("p", { className: "voll fehler klein", role: "alert", children: keyFehler })), SCHLUESSEL_SEITEN[v.art] && (_jsx("p", { className: "voll klein", children: _jsx("button", { type: "button", className: "verweis", onClick: () => {
                                        setKeyFehler(null);
                                        linkOeffnen(SCHLUESSEL_SEITEN[v.art]).catch((e) => setKeyFehler(e.message));
                                    }, children: `Schlüssel holen bei ${artName(v.art).replace(/-API$/, "")} ↗` }) }))] })), v.schluessel && budget && _jsx(GrenzeFeld, { id: `${p}-grenze`, wert: eigene, onGrenze: onGrenze }), art?.art === "claude-abo" && (_jsxs(_Fragment, { children: [_jsx("span", { className: "vdetail-etikett", children: "Anmeldung" }), _jsx("span", { className: "gedaempft klein", children: "\u00DCber Claude Code auf diesem Rechner, ohne Schl\u00FCssel und ohne Kosten je Aufruf." })] })), art && (_jsxs(_Fragment, { children: [_jsx("span", { className: "vdetail-etikett", children: "Test" }), _jsx(VerbindungTesten, { api: api, id: v.id })] })), _jsx("p", { className: "voll vdetail-fuss", children: istStandard ? (_jsx(Hilfe, { name: "Standard-API-Verbindung", text: `${STANDARD_HILFE} Deshalb lässt sie sich nicht löschen.`, children: _jsx("span", { className: "gedaempft klein", children: "Standard-API-Verbindung" }) })) : frage ? (_jsxs("span", { className: "zeile-knoepfe", role: "group", "aria-label": `„${v.name}“ löschen?`, children: [_jsx("span", { className: "klein", children: v.schluessel && v.schluessel !== STANDARD_KONTO ? "Mit ihrem Schlüssel löschen?" : "Wirklich löschen?" }), _jsx("button", { type: "button", onClick: onLoesche, children: "L\u00F6schen" }), _jsx("button", { type: "button", autoFocus: true, onClick: () => {
                                        setFrage(false);
                                        setTimeout(() => loeschen.current?.focus(), 0);
                                    }, children: "Behalten" })] })) : (_jsx("button", { ref: loeschen, type: "button", className: "verweis klein", "aria-label": `Verbindung „${v.name}“ löschen`, onClick: () => setFrage(true), children: "L\u00F6schen \u2026" })) })] }))] }));
}
/** The limit of one connection; empty means none of its own. Stored when the field is left. */
function GrenzeFeld({ id, wert, onGrenze }) {
    const [eingabe, setEingabe] = useState(wert === undefined ? "" : wert.toFixed(2));
    const [falsch, setFalsch] = useState(false);
    function speichere() {
        const leer = eingabe.trim() === "";
        const usd = leer ? null : budgetAusEingabe(eingabe);
        setFalsch(!leer && usd === null);
        if ((leer || usd !== null) && usd !== (wert ?? null))
            onGrenze(usd);
    }
    return (_jsxs(_Fragment, { children: [_jsx("label", { htmlFor: id, children: "Obergrenze" }), _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: id, inputMode: "decimal", autoComplete: "off", placeholder: "keine", value: eingabe, onChange: (e) => setEingabe(e.target.value), onBlur: speichere, onKeyDown: (e) => e.key === "Enter" && speichere() }), _jsx("span", { className: "gedaempft", children: "$" })] }), _jsx("p", { className: falsch ? "voll fehler klein" : "voll gedaempft klein", children: falsch
                    ? "Bitte einen Betrag in Dollar eintragen, z. B. 5 oder 2,50, oder leer lassen."
                    : "Kostet je Aufruf. Diese Grenze gilt zusätzlich zum Budget unten, im selben Zeitraum, auf allen Geräten. Leer: nur das Budget unten." })] }));
}
/** "Verbindung anlegen", then a small form: kind, name, the two models. The key follows in the row. */
function NeueVerbindung({ arten, vorhanden, onAnlegen, }) {
    const [art, setArt] = useState(null);
    const [entwurf, setEntwurf] = useState(null);
    const knopf = useRef(null);
    function beginne(a) {
        setArt(a);
        setEntwurf(neueVerbindung(a, vorhanden));
    }
    if (!art || !entwurf) {
        return (_jsxs("p", { className: "zeile-knoepfe vneu-knopf", children: [_jsx("button", { ref: knopf, type: "button", onClick: () => beginne(arten[0]), disabled: arten.length === 0, children: "Verbindung anlegen" }), _jsx(GespeichertMarke, { zeile: "v-liste" })] }));
    }
    const schliesse = () => {
        setArt(null);
        setEntwurf(null);
        setTimeout(() => knopf.current?.focus(), 0);
    };
    return (_jsxs("form", { className: "vdetail vneu", "aria-labelledby": "h-vneu", onSubmit: (e) => {
            e.preventDefault();
            const name = entwurf.name.trim();
            if (name)
                void onAnlegen({ ...entwurf, name }).then(schliesse);
        }, onKeyDown: (e) => e.key === "Escape" && schliesse(), children: [_jsx("h3", { className: "voll", id: "h-vneu", children: "Neue Verbindung" }), _jsx("span", { className: "vdetail-etikett", children: "Art" }), _jsx("span", { className: "auswahl", role: "group", "aria-label": "Art", children: arten.map((a) => (_jsx("button", { type: "button", "aria-pressed": a.art === art.art, onClick: () => beginne(a), children: artName(a.art) }, a.art))) }), _jsx("label", { htmlFor: "vneu-name", children: "Name" }), _jsx("input", { id: "vneu-name", autoFocus: true, value: entwurf.name, onChange: (e) => setEntwurf({ ...entwurf, name: e.target.value }) }), art.modelle.length > 0 && (_jsxs(_Fragment, { children: [_jsx("label", { htmlFor: "vneu-normal", children: "Modell normal" }), _jsx(ModellWahl, { id: "vneu-normal", art: art, wert: entwurf.modelle.normal, onWahl: (m) => setEntwurf({ ...entwurf, modelle: { ...entwurf.modelle, normal: m } }) }), _jsx("label", { htmlFor: "vneu-schnell", children: "Modell schnell" }), _jsx(ModellWahl, { id: "vneu-schnell", art: art, wert: entwurf.modelle.schnell, onWahl: (m) => setEntwurf({ ...entwurf, modelle: { ...entwurf.modelle, schnell: m } }) })] })), entwurf.schluessel && _jsx("p", { className: "voll gedaempft klein", children: "Den Schl\u00FCssel hinterlegst du danach in der Zeile der Verbindung." }), _jsxs("p", { className: "voll zeile-knoepfe", children: [_jsx("button", { type: "submit", className: "primaer", disabled: !entwurf.name.trim(), children: "Anlegen" }), _jsx("button", { type: "button", onClick: schliesse, children: "Abbrechen" })] })] }));
}
