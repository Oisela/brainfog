import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fokusPauseMs, timerStore, zeitText } from "./timerStore";
import "./pausen.css";
const UMFANG = 2 * Math.PI * 80;
/**
 * Header timer beside Feedback and Focus mode (4. 12.):
 * - Fokus: counts up quietly (header shows only a subtle dot so the clock never pulls you out of flow);
 *   opening it shows the round dial, and stopping launches 1/5 of the worked time as a break.
 * - Pomodoro: configurable work/break minutes on a round dial, triggers the break overlay automatically.
 */
export function TimerKnopf() {
    const s = useSyncExternalStore(timerStore.abonniere, timerStore.zustand);
    const [offen, setOffen] = useState(false);
    const [arbeit, setArbeit] = useState(String(s.arbeitMin));
    const [pause, setPause] = useState(String(s.pauseMin));
    const wrap = useRef(null);
    useEffect(() => {
        setArbeit(String(s.arbeitMin));
        setPause(String(s.pauseMin));
    }, [s.arbeitMin, s.pauseMin]);
    useEffect(() => {
        if (!offen)
            return;
        const zu = (e) => {
            if (!wrap.current?.contains(e.target))
                setOffen(false);
        };
        const esc = (e) => {
            if (e.key === "Escape")
                setOffen(false);
        };
        document.addEventListener("pointerdown", zu, true);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("pointerdown", zu, true);
            document.removeEventListener("keydown", esc);
        };
    }, [offen]);
    const istFokus = s.modus === "fokus";
    const aktiv = s.status === "laeuft" || s.status === "pausiert";
    const restMs = Math.max(0, s.arbeitMin * 60_000 - s.vergangenMs);
    const anzeigeMs = istFokus ? s.vergangenMs : restMs;
    const pauseMinFokus = Math.round(fokusPauseMs(s.vergangenMs) / 60_000);
    // In Fokus work mode keep the header free of ticking digits so checking the time is a deliberate stop.
    const kopfZeit = s.status === "pause"
        ? zeitText(s.pauseZielMs - s.vergangenMs)
        : aktiv && !istFokus
            ? zeitText(anzeigeMs)
            : null;
    const fortschritt = istFokus
        ? s.status === "bereit"
            ? 0
            : Math.max(0.02, (s.vergangenMs % 3_600_000) / 3_600_000)
        : s.status === "bereit"
            ? 1
            : Math.max(0, Math.min(1, restMs / (s.arbeitMin * 60_000)));
    function uebernimmLaengen() {
        const a = Number(arbeit);
        const p = Number(pause);
        if (Number.isFinite(a) && Number.isFinite(p) && a >= 1 && p >= 1) {
            timerStore.setzeLaengen(a, p);
        }
    }
    function stoppeUndPause() {
        if (istFokus && s.vergangenMs < 60_000) {
            timerStore.zuruecksetzen();
            return;
        }
        setOffen(false);
        timerStore.startePause();
    }
    return (_jsxs("div", { className: "timer-wrap", ref: wrap, children: [_jsxs("button", { type: "button", className: `kopf-knopf timer-knopf${aktiv ? " aktiv" : ""}`, "aria-label": "Timer", "aria-expanded": offen, "aria-haspopup": "dialog", title: aktiv ? (istFokus ? "Fokus läuft – klicken zum Nachsehen & Stoppen" : `Pomodoro (${zeitText(anzeigeMs)})`) : "Timer (Fokus & Pomodoro)", onClick: () => setOffen((o) => !o), children: [_jsxs("svg", { className: "symbol", viewBox: "0 0 20 20", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [_jsx("circle", { cx: "10", cy: "11", r: "6.5" }), _jsx("path", { d: "M10 7.5V11l2.5 1.5M8 2.5h4" })] }), kopfZeit && _jsx("span", { className: "timer-kopf-zeit", children: kopfZeit }), aktiv && istFokus && _jsx("span", { className: "timer-punkt", "aria-hidden": "true" })] }), offen && (_jsxs("div", { className: "timer-feld", role: "dialog", "aria-label": "Timer", children: [_jsxs("div", { className: "timer-modi", role: "tablist", "aria-label": "Timer-Modus", children: [_jsx("button", { type: "button", role: "tab", "aria-selected": istFokus, onClick: () => timerStore.setzeModus("fokus"), children: "Fokus" }), _jsx("button", { type: "button", role: "tab", "aria-selected": !istFokus, onClick: () => timerStore.setzeModus("pomodoro"), children: "Pomodoro" })] }), _jsxs("div", { className: "timer-mitte", children: [_jsxs("div", { className: `timer-uhr${s.status === "laeuft" ? " laeuft" : ""}`, children: [_jsxs("svg", { className: "timer-ring", viewBox: "0 0 180 180", "aria-hidden": "true", children: [_jsx("circle", { className: "timer-ring-spur", cx: "90", cy: "90", r: "80" }), _jsx("circle", { className: "timer-ring-stand", cx: "90", cy: "90", r: "80", strokeDasharray: UMFANG, strokeDashoffset: UMFANG * (1 - fortschritt) })] }), _jsxs("div", { className: "timer-uhr-innen", children: [_jsx("div", { className: "timer-zeit", role: "timer", "aria-live": "off", children: zeitText(anzeigeMs) }), _jsxs("div", { className: "timer-symbole", children: [aktiv && (_jsx("button", { type: "button", className: "timer-rund-klein", "aria-label": "Zur\u00FCcksetzen", title: "Zur\u00FCcksetzen", onClick: () => timerStore.zuruecksetzen(), children: _jsxs("svg", { viewBox: "0 0 20 20", width: 15, height: 15, fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [_jsx("path", { d: "M4.5 10a5.5 5.5 0 1 0 1.4-3.7L4.5 7.5" }), _jsx("path", { d: "M4.5 4.2v3.3h3.3" })] }) })), s.status === "laeuft" ? (_jsx("button", { type: "button", className: "timer-rund primaer", "aria-label": "Anhalten", title: "Anhalten", onClick: () => timerStore.pausiere(), children: _jsxs("svg", { viewBox: "0 0 20 20", width: 18, height: 18, fill: "currentColor", "aria-hidden": "true", children: [_jsx("rect", { x: "5.5", y: "4.5", width: "3.2", height: "11", rx: "1" }), _jsx("rect", { x: "11.3", y: "4.5", width: "3.2", height: "11", rx: "1" })] }) })) : (_jsx("button", { type: "button", className: "timer-rund primaer", "aria-label": s.status === "pausiert" ? "Weiter" : "Starten", title: s.status === "pausiert" ? "Weiter" : "Starten", onClick: () => timerStore.starte(), children: _jsx("svg", { viewBox: "0 0 20 20", width: 18, height: 18, fill: "currentColor", "aria-hidden": "true", children: _jsx("path", { d: "M6.8 4.4 16 10l-9.2 5.6V4.4Z" }) }) })), aktiv && (_jsx("button", { type: "button", className: `timer-rund-klein${istFokus && s.vergangenMs >= 60_000 ? " timer-stopp-bereit" : ""}`, "aria-label": istFokus && s.vergangenMs >= 60_000 ? `Stoppen und ${pauseMinFokus} min Pause starten` : "Stoppen", title: istFokus && s.vergangenMs >= 60_000 ? `Stopp → ${pauseMinFokus} min Pause` : "Stoppen", onClick: stoppeUndPause, children: _jsx("svg", { viewBox: "0 0 20 20", width: 13, height: 13, fill: "currentColor", "aria-hidden": "true", children: _jsx("rect", { x: "4.5", y: "4.5", width: "11", height: "11", rx: "2" }) }) }))] })] })] }), istFokus && (_jsx("p", { className: "klein gedaempft timer-hinweis", children: s.vergangenMs >= 60_000
                                    ? `Stopp startet ${pauseMinFokus} min Pause`
                                    : "Zählt leise mit – Stopp startet deine Pause." }))] }), !istFokus && (_jsxs("div", { className: "timer-laengen", children: [_jsxs("label", { children: [_jsx("span", { className: "klein gedaempft", children: "Lernen" }), _jsxs("span", { className: "timer-min", children: [_jsx("input", { type: "number", min: 1, max: 240, value: arbeit, onChange: (e) => setArbeit(e.target.value), onBlur: uebernimmLaengen, onKeyDown: (e) => e.key === "Enter" && uebernimmLaengen() }), "min"] })] }), _jsxs("label", { children: [_jsx("span", { className: "klein gedaempft", children: "Pause" }), _jsxs("span", { className: "timer-min", children: [_jsx("input", { type: "number", min: 1, max: 60, value: pause, onChange: (e) => setPause(e.target.value), onBlur: uebernimmLaengen, onKeyDown: (e) => e.key === "Enter" && uebernimmLaengen() }), "min"] })] })] }))] }))] }));
}
