import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { gemerkterGespraechsweg } from "../sprache/live";
import { freiSteuerung } from "./frei/steuerung";
import { AUFWAENDE, AUFWAND_TEXT, STANDARD_AUFWAND } from "./gefuehrt/aufwand";
import { tauriVerbindungenApi, VERBINDUNGEN_GEAENDERT, } from "./verbindungen";
/**
 * Settings › Tutor: default model and effort for free conversation and lesson preparation.
 * Stored in the same `verbindungen.json` the tutor panel reads and updates.
 */
export function TutorModelle({ api = tauriVerbindungenApi, onVerbindungen, onLiveModus, }) {
    const [stand, setStand] = useState(null);
    // Gemini Live replaces only the spoken conversation; without this the model below looks unused (#1329).
    const [geminiLive] = useState(() => gemerkterGespraechsweg() === "gemini_live");
    const [fehler, setFehler] = useState(null);
    const { melde } = useGespeichert();
    useEffect(() => {
        let aktiv = true;
        api.lesen().then((s) => aktiv && setStand(s), (e) => aktiv && setFehler(String(e)));
        return () => {
            aktiv = false;
        };
    }, [api]);
    if (!stand) {
        return (_jsxs("section", { id: "e-tutor-modelle", "aria-labelledby": "h-tutor-modelle", "data-testid": "tutor-modelle", children: [_jsx("h2", { id: "h-tutor-modelle", children: "Standard-Modell und Aufwand" }), fehler ? _jsx("p", { className: "fehler klein", children: fehler }) : _jsx("p", { className: "gedaempft klein", children: "Modelle werden gelesen \u2026" })] }));
    }
    if (stand.kaputt) {
        return (_jsxs("section", { id: "e-tutor-modelle", "aria-labelledby": "h-tutor-modelle", "data-testid": "tutor-modelle", children: [_jsx("h2", { id: "h-tutor-modelle", children: "Standard-Modell und Aufwand" }), _jsxs("p", { className: "gedaempft klein", children: ["Die Datei mit deinen Verbindungen l\u00E4sst sich nicht lesen.", " ", onVerbindungen && (_jsx("button", { type: "button", className: "verweis", onClick: onVerbindungen, children: "Unter Verbindungen beheben" }))] })] }));
    }
    const { daten, arten } = stand;
    // Kinds without models (e.g. ElevenLabs voice) are never a tutor brain.
    const gehirnModelle = daten.verbindungen.flatMap((v) => {
        const a = arten.find((x) => x.art === v.art);
        if (!a || a.modelle.length === 0)
            return [];
        return a.modelle.map((m) => ({
            schluessel: `${v.id}\n${m.id}`,
            name: `${m.name} · ${v.name}`,
        }));
    });
    if (gehirnModelle.length === 0) {
        return (_jsxs("section", { id: "e-tutor-modelle", "aria-labelledby": "h-tutor-modelle", "data-testid": "tutor-modelle", children: [_jsx("h2", { id: "h-tutor-modelle", children: "Standard-Modell und Aufwand" }), _jsxs("p", { className: "gedaempft klein", children: ["Noch keine Verbindung mit Modell angelegt.", " ", onVerbindungen && (_jsx("button", { type: "button", className: "verweis", onClick: onVerbindungen, children: "Unter Verbindungen anlegen" }))] })] }));
    }
    async function speichere(neu, wo) {
        try {
            await api.speichern(neu);
            setStand((s) => s && { ...s, daten: neu });
            setFehler(null);
            melde(wo);
            void freiSteuerung.lade();
            window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const modellWert = (id, zweck) => {
        if (!id)
            return "";
        const v = daten.verbindungen.find((x) => x.id === id);
        if (!v)
            return "";
        const k = `${v.id}\n${v.modelle[zweck]}`;
        return gehirnModelle.some((m) => m.schluessel === k) ? k : "";
    };
    const freiWert = modellWert(daten.tutoren.frei, "schnell");
    const vorbereitenWert = modellWert(daten.tutoren.vorbereiten ?? daten.tutoren.frei, "normal");
    const aufwandWert = (w) => w && AUFWAENDE.includes(w) ? w : STANDARD_AUFWAND;
    const waehleGespraech = (wert) => {
        const [id, modell] = wert.split("\n");
        if (!id || !modell)
            return;
        const wechsel = id !== daten.tutoren.frei;
        const gefuehrt = wechsel ? (daten.tutoren.gefuehrt ?? daten.tutoren.frei) : daten.tutoren.gefuehrt;
        const vorbereiten = wechsel ? (daten.tutoren.vorbereiten ?? daten.tutoren.frei) : daten.tutoren.vorbereiten;
        const verbindungen = daten.verbindungen.map((v) => v.id === id ? { ...v, modelle: { ...v.modelle, schnell: modell } } : v);
        void speichere({ ...daten, verbindungen, tutoren: { ...daten.tutoren, frei: id, gefuehrt, vorbereiten } }, "t-frei");
    };
    const waehleVorbereiten = (wert) => {
        const [id, modell] = wert.split("\n");
        if (!id || !modell)
            return;
        const verbindungen = daten.verbindungen.map((v) => v.id === id ? { ...v, modelle: { ...v.modelle, normal: modell } } : v);
        void speichere({ ...daten, verbindungen, tutoren: { ...daten.tutoren, vorbereiten: id } }, "t-vorbereiten");
    };
    const setzeAufwand = (feld, wert, zeile) => void speichere({ ...daten, tutoren: { ...daten.tutoren, [feld]: wert } }, zeile);
    return (_jsxs("section", { id: "e-tutor-modelle", "aria-labelledby": "h-tutor-modelle", "data-testid": "tutor-modelle", children: [_jsx("h2", { id: "h-tutor-modelle", children: "Standard-Modell und Aufwand" }), _jsx(Zeile, { name: "Gespr\u00E4ch", hilfe: "Freier Tutor neben dem Stoff. Standard-Modell und Aufwand, im Tutor jederzeit \u00E4nderbar.", children: _jsxs("span", { className: "zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "t-frei" }), _jsxs("select", { "aria-label": "Standard-Modell f\u00FCr Gespr\u00E4ch", value: freiWert, onChange: (e) => waehleGespraech(e.target.value), children: [!freiWert && _jsx("option", { value: "", children: "Keine" }), gehirnModelle.map((m) => (_jsx("option", { value: m.schluessel, children: m.name }, m.schluessel)))] }), _jsx("select", { "aria-label": "Standard-Aufwand f\u00FCr Gespr\u00E4ch", value: aufwandWert(daten.tutoren.frei_aufwand), disabled: !freiWert, onChange: (e) => setzeAufwand("frei_aufwand", e.target.value, "t-frei"), children: AUFWAENDE.map((a) => (_jsx("option", { value: a, children: AUFWAND_TEXT[a] ?? a }, a))) })] }) }), geminiLive && (_jsxs("p", { className: "klein gedaempft", "data-testid": "tutor-gemini-live-hinweis", children: ["Live (gesprochen) l\u00E4uft \u00FCber Gemini Live; getippt nimmt der Tutor dieses Modell.", " ", onLiveModus && (_jsx("button", { type: "button", className: "verweis", onClick: onLiveModus, children: "Live-Modus" }))] })), _jsx(Zeile, { name: "Lektion", hilfe: "Vorbereiten von Lektionen und \u00DCbungen. Vorgabe f\u00FCr neue Lektionen; der Aufwand gilt auch f\u00FCr Korrektur und KI-Probepr\u00FCfung.", children: _jsxs("span", { className: "zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "t-vorbereiten" }), _jsxs("select", { "aria-label": "Standard-Modell f\u00FCr Lektion", value: vorbereitenWert, onChange: (e) => waehleVorbereiten(e.target.value), children: [!vorbereitenWert && _jsx("option", { value: "", children: "Keine" }), gehirnModelle.map((m) => (_jsx("option", { value: m.schluessel, children: m.name }, m.schluessel)))] }), _jsx("select", { "aria-label": "Standard-Aufwand f\u00FCr Lektion", value: aufwandWert(daten.tutoren.vorbereiten_aufwand), disabled: !vorbereitenWert, onChange: (e) => setzeAufwand("vorbereiten_aufwand", e.target.value, "t-vorbereiten"), children: AUFWAENDE.map((a) => (_jsx("option", { value: a, children: AUFWAND_TEXT[a] ?? a }, a))) })] }) }), fehler && (_jsx("p", { className: "fehler klein", role: "status", children: fehler }))] }));
}
