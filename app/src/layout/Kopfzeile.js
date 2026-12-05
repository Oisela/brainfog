import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import appSymbol from "../../src-tauri/icons/128x128.png";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { lektionFenster } from "../brett/lektion";
import { tafelReiter } from "../buehne/tafelReiter";
import { SymbolBild } from "../design/SymbolBild";
import { Haken } from "../design/Tinte";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { TimerKnopf } from "../pomodoro/TimerKnopf";
import { UpdateKnopf } from "../update/UpdateHinweis";
import VersionMarke from "../update/VersionMarke";
import { ABLAGE_ANSICHTEN, ORTE, ortVon } from "./ansichten";
import { SyncZeichen } from "./SyncZeichen";
/** "Strg+⇧+F" as `aria-keyshortcuts` wants it. */
function tastenName(kuerzel) {
    return kuerzel.replace("Strg", "Control").replace("⇧", "Shift");
}
/**
 * A mouse click must not leave the focus on the place: Space belongs to the view now (in
 * "Wiederholen" it turns the card) and would press the button again. `detail` is 0 for a keyboard
 * press, and a keyboard user keeps their place.
 */
function loseFokus(e) {
    if (e.detail > 0)
        e.currentTarget.blur();
}
function OrtKnopf({ ort, aktiv, neu, onWaehle }) {
    const titel = ort.kuerzel ? `${ort.titel} (${ort.kuerzel})` : ort.titel;
    return (_jsxs("button", { className: "ort", "aria-current": aktiv ? "page" : undefined, "aria-label": ort.titel, "aria-keyshortcuts": ort.kuerzel ? tastenName(ort.kuerzel) : undefined, "aria-description": neu ? "neue Tafel" : undefined, "data-neu": neu ? "" : undefined, title: neu ? `${titel}: neue Tafel` : titel, onClick: (e) => {
            onWaehle(ort.ansicht);
            loseFokus(e);
        }, children: [ort.symbol && _jsx(SymbolBild, { name: ort.symbol }), _jsx("span", { className: ort.symbol ? "ort-titel ort-wort" : "ort-titel", children: ort.titel }), neu && _jsx("span", { className: "ort-punkt", "aria-hidden": "true" }), ort.kuerzel && _jsx("kbd", { children: ort.kuerzel })] }));
}
const LAUF_TEXT = { laeuft: "wird vorbereitet", bereit: "ist fertig, öffnen", wartet: "wartet auf dich" };
/**
 * Where the preparations of lessons and exercises stand (VH2): one chip in the middle of the
 * header per run, in the look of the update notice. It says "Lektion wird vorbereitet (2/3)", goes
 * green and clear once it is ready, and a click brings its window back on the page Tutor.
 */
function LaufMarken({ onWaehle }) {
    const laeufe = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.laeufe);
    if (laeufe.length === 0)
        return null;
    return (_jsx("div", { className: "kopf-mitte", role: "group", "aria-label": "Vorbereitungen", children: laeufe.map((lauf) => (_jsxs("button", { className: "kopf-lauf", "data-art": lauf.art, title: "Fenster \u00F6ffnen", onClick: (e) => {
                onWaehle("tutor");
                lektionFenster.setzeKlein(false, lauf.key);
                loseFokus(e);
            }, children: [lauf.art === "laeuft" ? _jsx("span", { className: "dreht", "aria-hidden": "true" }) : lauf.art === "bereit" ? _jsx(Haken, {}) : _jsx(SymbolBild, { name: "uhr" }), _jsxs("span", { role: "status", children: [lauf.was, " ", LAUF_TEXT[lauf.art], lauf.art === "laeuft" && lauf.gesamt > 0 ? ` (${lauf.fertig}/${lauf.gesamt})` : ""] })] }, lauf.key))) }));
}
/**
 * The narrow header with the places, in place of the sidebar (UI-G-1, entwuerfe/gesamt): to
 * learn on the left, the workshop on the right behind a rule.
 */
export function Kopfzeile({ aktiv, onWaehle, onFokus, fokusKnopf }) {
    const ort = ortVon(aktiv);
    const kopf = useRef(null);
    // A tafel came while he was elsewhere: a dot on the tab, the app does not jump there (0.8.11, B3).
    const tafelNeu = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().neu);
    // The tab exists only while there is a tafel; the minus on the open tab puts it away.
    const tafelDa = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().tafeln.length > 0);
    const orte = (bereich) => ORTE.filter((o) => o.bereich === bereich && (o.id !== "tafel" || tafelDa || ort === "tafel")).map((o) => o.id === "tafel" && ort === "tafel" ? (_jsxs("span", { className: "ort-gruppe", children: [_jsx(OrtKnopf, { ort: o, aktiv: true, neu: false, onWaehle: onWaehle }), _jsx("button", { className: "ort-zu", "aria-label": "Tafel schlie\u00DFen", title: "Tafel schlie\u00DFen", onClick: () => {
                    tafelReiter.leere();
                    onWaehle("tutor");
                }, children: "\u2212" })] }, o.id)) : (_jsx(OrtKnopf, { ort: o, aktiv: o.id === ort, neu: o.id === "tafel" && tafelNeu && ort !== "tafel", onWaehle: onWaehle }, o.id)));
    // Panels fixed to the window edge (tutor bar, suggestions) start below the header, whatever
    // stands above it (the test-vault strip) and however tall the density makes it.
    useLayoutEffect(() => {
        const el = kopf.current;
        if (!el)
            return;
        const wurzel = document.documentElement;
        const setze = () => wurzel.style.setProperty("--kopf-unten", `${Math.round(el.getBoundingClientRect().bottom)}px`);
        setze();
        const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
        beobachter?.observe(el);
        window.addEventListener("resize", setze);
        return () => {
            beobachter?.disconnect();
            window.removeEventListener("resize", setze);
            wurzel.style.removeProperty("--kopf-unten");
        };
    }, []);
    return (_jsxs("header", { className: "kopfzeile tinte-unter", ref: kopf, children: [_jsx("img", { className: "kopf-symbol", src: appSymbol, alt: "Brainfog", width: 26, height: 26 }), _jsx("nav", { className: "kopf-orte", "aria-label": "Lernen", children: orte("lernen") }), _jsx(LaufMarken, { onWaehle: onWaehle }), _jsxs("div", { className: "kopf-rechts", children: [_jsx("span", { className: "kopf-update", children: _jsx(UpdateKnopf, {}) }), _jsx(SyncZeichen, { schmal: true }), _jsx("span", { className: "kopf-version", children: _jsx(VersionMarke, {}) }), _jsx(TimerKnopf, {}), _jsx("button", { className: "kopf-knopf", "aria-label": "Feedback", "aria-keyshortcuts": "Control+Shift+M", title: "Feedback (Strg+Umschalt+M)", onClick: (e) => {
                            fordereFeedbackAn();
                            loseFokus(e);
                        }, children: _jsx(SymbolBild, { name: "feedback" }) }), _jsx("button", { ref: fokusKnopf, className: "kopf-knopf", "aria-label": "Fokus-Modus", "aria-keyshortcuts": "Control+Shift+F", title: "Fokus-Modus (Strg+Umschalt+F)", onClick: (e) => {
                            onFokus();
                            loseFokus(e);
                        }, children: _jsx(SymbolBild, { name: "fokus" }) })] }), _jsx("span", { className: "kopf-teiler", "aria-hidden": "true" }), _jsx("nav", { className: "kopf-orte", "aria-label": "Werkstatt", children: orte("werkstatt") })] }));
}
/**
 * Sub-views of the place "Cortex" (Übersicht, Wiederholen), so quick cards stay reachable without
 * cluttering the top header.
 */
export function AblageReihe({ aktiv, onWaehle }) {
    if (ortVon(aktiv) !== "faecher")
        return null;
    return (_jsx("nav", { className: "ablage-reihe", "aria-label": "Cortex", children: ABLAGE_ANSICHTEN.map((a) => (_jsx("button", { className: "ort", "aria-current": a.id === aktiv ? "page" : undefined, "aria-label": a.titel, "aria-keyshortcuts": a.kuerzel ? tastenName(a.kuerzel) : undefined, title: a.kuerzel ? `${a.titel} (${a.kuerzel})` : undefined, onClick: (e) => {
                onWaehle(a.id);
                loseFokus(e);
            }, children: a.titel }, a.id))) }));
}
