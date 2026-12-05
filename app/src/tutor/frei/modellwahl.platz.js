import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { fuelle } from "../../design/steckplatz";
import { AUFWAND_TEXT } from "../gefuehrt/aufwand";
import { freiSteuerung } from "./steuerung";
export const modellwahlApi = {
    lies: () => invoke("tutor_frei_wahl"),
    setze: (m, aufwand) => invoke("tutor_frei_waehlen", { verbindung: m.verbindung, modell: m.modell, aufwand }),
    setzeVorbereiten: (m, aufwand) => invoke("tutor_vorbereiten_waehlen", { verbindung: m.verbindung, modell: m.modell, aufwand }),
};
const schluessel = (m) => `${m.verbindung}\n${m.modell}`;
/** The model list of every brain connection; shared by the gear and the lesson window (MW1). */
function ModellListe({ wahl, wert, onWahl, name }) {
    return (_jsxs("select", { "aria-label": name, value: wert ? schluessel(wert) : "", onChange: (e) => onWahl(wahl.modelle.find((m) => schluessel(m) === e.target.value)), children: [!wert && (_jsx("option", { value: "", disabled: true, children: "Keine Verbindung" })), wahl.modelle.map((m) => (_jsx("option", { value: schluessel(m), children: m.name }, schluessel(m))))] }));
}
/** The thinking levels; off while no model is chosen. */
function Stufen({ wahl, wert, onWahl, name }) {
    return (_jsx("select", { "aria-label": name, value: wert, disabled: !onWahl, onChange: (e) => onWahl?.(e.target.value), children: wahl.aufwaende.map((a) => (_jsx("option", { value: a, children: AUFWAND_TEXT[a] ?? a }, a))) }));
}
/**
 * The choice of model and thinking level for one lesson (0.8.22, MW1): starts on the preparation
 * default of the gear and changes nothing there, the pick goes only with this lesson's Los.
 */
export function LektionModellwahl({ wert, onWahl }) {
    const [wahl, setWahl] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aus = false;
        modellwahlApi.lies().then((w) => {
            if (aus)
                return;
            setWahl(w);
            if (!wert && w?.vorbereiten)
                onWahl({ verbindung: w.vorbereiten.verbindung, modell: w.vorbereiten.modell, aufwand: w.vorbereiten_aufwand });
        }, (e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, []);
    if (!wahl)
        return fehler ? _jsx("p", { className: "klein gedaempft", role: "alert", children: fehler }) : null;
    const modell = (wert && wahl.modelle.find((m) => m.verbindung === wert.verbindung && m.modell === wert.modell)) ?? null;
    const aufwand = wert?.aufwand ?? wahl.vorbereiten_aufwand;
    return (_jsxs("div", { className: "modellwahl", children: [_jsx("span", { className: "modellwahl-kopf" }), _jsx("span", { className: "modellwahl-kopf", children: "Modell" }), _jsx("span", { className: "modellwahl-kopf", children: "Denkstufe" }), _jsx("span", { children: "Diese Lektion" }), _jsx(ModellListe, { wahl: wahl, wert: modell, onWahl: (m) => m && onWahl({ verbindung: m.verbindung, modell: m.modell, aufwand }), name: "Modell f\u00FCr diese Lektion" }), _jsx(Stufen, { wahl: wahl, wert: aufwand, onWahl: modell ? (a) => onWahl({ verbindung: modell.verbindung, modell: modell.modell, aufwand: a }) : null, name: "Denkstufe f\u00FCr diese Lektion" }), _jsx("p", { className: "klein gedaempft modellwahl-fehler", children: "st\u00E4rker = gr\u00FCndlicher, langsamer" })] }));
}
/**
 * The gear of the tutor window (0.7, K8; split in 0.8, S2): conversation (fast) and preparation
 * (strong) models, and the effort, across every brain connection (subscription and API). Read anew
 * each time the gear opens, so a change under Einstellungen › Verbindungen shows. Settings
 * › Verbindungen shows the same choice (0.8.22, MR1) and passes `onGeaendert` to read again.
 */
export function Modellwahl({ onGeaendert } = {}) {
    const [wahl, setWahl] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aus = false;
        modellwahlApi.lies().then((w) => aus || setWahl(w), (e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, []);
    if (!wahl)
        return fehler ? _jsx("p", { className: "klein gedaempft", role: "alert", children: fehler }) : null;
    const setze = async (m, aufwand) => {
        if (!m)
            return;
        try {
            await modellwahlApi.setze(m, aufwand);
            setWahl({ ...wahl, gewaehlt: m, aufwand });
            setFehler(null);
            // The line of the bar names the connection and model it runs on.
            void freiSteuerung.lade();
            onGeaendert?.();
        }
        catch (e) {
            setFehler(String(e));
        }
    };
    const setzeVorbereiten = async (m, aufwand) => {
        if (!m)
            return;
        try {
            await modellwahlApi.setzeVorbereiten(m, aufwand);
            setWahl({ ...wahl, vorbereiten: m, vorbereiten_aufwand: aufwand });
            setFehler(null);
            onGeaendert?.();
        }
        catch (e) {
            setFehler(String(e));
        }
    };
    const modellListe = (wert, waehle, name) => (_jsx(ModellListe, { wahl: wahl, wert: wert, onWahl: waehle, name: name }));
    const stufen = (wert, waehle, name) => (_jsx(Stufen, { wahl: wahl, wert: wert, onWahl: waehle, name: name }));
    // One line per job: model, then thinking level (3. 12.).
    return (_jsxs("div", { className: "modellwahl", children: [_jsx("span", { className: "modellwahl-kopf" }), _jsx("span", { className: "modellwahl-kopf", children: "Modell" }), _jsx("span", { className: "modellwahl-kopf", children: "Denkstufe" }), _jsx("span", { children: "Gespr\u00E4ch" }), modellListe(wahl.gewaehlt, (m) => void setze(m, wahl.aufwand), "Modell fürs Gespräch"), stufen(wahl.aufwand, wahl.gewaehlt ? (a) => void setze(wahl.gewaehlt ?? undefined, a) : null, "Denkstufe fürs Gespräch"), _jsx("span", { children: "Vorbereitung" }), modellListe(wahl.vorbereiten, (m) => void setzeVorbereiten(m, wahl.vorbereiten_aufwand), "Modell für die Vorbereitung"), stufen(wahl.vorbereiten_aufwand, wahl.vorbereiten ? (a) => void setzeVorbereiten(wahl.vorbereiten ?? undefined, a) : null, "Denkstufe für die Vorbereitung"), fehler && (_jsx("p", { className: "klein gedaempft modellwahl-fehler", role: "alert", children: fehler }))] }));
}
// Before the tempo's neighbours: model and effort come first in the gear (design `ablaeufe/`, Frei).
fuelle("zahnrad", () => _jsx(Modellwahl, {}), -1);
