import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../design/Dialog";
import { lernpauseMerken, pomodoroLesen } from "../einstellungen/befehle";
import { pausenErfolg } from "./erfolg";
import { lerntGerade, regung } from "./lernt";
import { PausenBaum } from "./PausenBaum";
import { timerStore } from "./timerStore";
import { MAX_SCHRITT_MS, restText, schritt, START } from "./uhr";
import "./pausen.css";
const TAKT_MS = 1000;
const REGUNGEN = ["keydown", "pointerdown", "pointermove", "wheel"];
function alsLaengen(l) {
    return l.an ? { arbeitMs: l.arbeit_min * 60_000, pauseMs: l.pause_min * 60_000 } : null;
}
/** Hidden or in the background the clock stands: it runs only with the eyes on the app. */
function siehtHin() {
    return document.visibilityState === "visible" && document.hasFocus();
}
/**
 * Counts real learning in the background, nothing of it is visible, and darkens the screen for a
 * break when the work phase is over. Lives in the shell, so it does not care which view or mode
 * is underneath. While a break shows it takes every key, so nothing underneath reacts: Esc ends
 * the break and not focus mode, Enter does not send an answer.
 */
export function PausenUhr({ gesperrt }) {
    const manu = useSyncExternalStore(timerStore.abonniere, timerStore.zustand);
    const manuAktiv = manu.status === "laeuft" || manu.status === "pause";
    const manuAktivRef = useRef(manuAktiv);
    manuAktivRef.current = manuAktiv;
    const [uhr, setUhr] = useState(START);
    const uhrRef = useRef(uhr);
    const arbeitsbeginn = useRef(0);
    const [erfolg, setErfolg] = useState(null);
    const manuPause = manu.status === "pause";
    const inPause = manuPause || uhr.phase === "pause";
    const laengen = useRef(null);
    const gesperrtRef = useRef(gesperrt);
    gesperrtRef.current = gesperrt;
    const flaeche = useRef(null);
    function setze(neu) {
        const alt = uhrRef.current;
        uhrRef.current = neu;
        // During work nothing is drawn, so a whole phase passes without a render.
        if (alt.phase === "pause" || neu.phase === "pause")
            setUhr(neu);
        if (alt.phase === "pause" && neu.phase === "arbeit") {
            const sekunden = Math.round((alt.vorbeiMs + TAKT_MS) / 1000);
            lernpauseMerken(sekunden).catch(() => { });
        }
    }
    useEffect(() => {
        const lade = () => pomodoroLesen().then((l) => {
            laengen.current = alsLaengen(l);
        }, () => { });
        void lade();
        let letzter = Date.now();
        let lernte = false;
        const takt = window.setInterval(() => {
            const jetzt = Date.now();
            const dt = Math.max(0, jetzt - letzter);
            letzter = jetzt;
            const lernt = !gesperrtRef.current && !manuAktivRef.current && siehtHin() && lerntGerade(jetzt);
            // Settings change in another view, so a new start of learning is the moment to read them.
            if (lernt && !lernte)
                void lade();
            lernte = lernt;
            const alt = uhrRef.current;
            const neu = schritt(alt, dt, lernt, laengen.current);
            if (alt.phase === "arbeit" && alt.arbeitMs === 0 && neu.phase === "arbeit" && neu.arbeitMs > 0) {
                arbeitsbeginn.current = jetzt - Math.min(dt, MAX_SCHRITT_MS);
            }
            setze(neu);
        }, TAKT_MS);
        return () => window.clearInterval(takt);
    }, []);
    useEffect(() => {
        const melde = () => regung();
        for (const art of REGUNGEN)
            window.addEventListener(art, melde, { capture: true, passive: true });
        return () => {
            for (const art of REGUNGEN)
                window.removeEventListener(art, melde, { capture: true });
        };
    }, []);
    useEffect(() => {
        if (!inPause) {
            setErfolg(null);
            return;
        }
        let aktiv = true;
        const seit = manuPause ? manu.startZeit : arbeitsbeginn.current;
        void pausenErfolg(seit).then((daten) => {
            if (aktiv)
                setErfolg(daten);
        }, () => {
            if (aktiv)
                setErfolg("fehler");
        });
        return () => {
            aktiv = false;
        };
    }, [inPause, manuPause, manu.startZeit]);
    if (!inPause)
        return null;
    const gesamtMs = manuPause ? manu.pauseZielMs : laengen.current?.pauseMs ?? 0;
    const vorbeiMs = manuPause ? manu.vergangenMs : uhr.phase === "pause" ? uhr.vorbeiMs : 0;
    const restMs = Math.max(0, gesamtMs - vorbeiMs);
    const fortschritt = gesamtMs > 0 ? Math.max(0, Math.min(1, vorbeiMs / gesamtMs)) : 0;
    const beende = () => {
        if (manuPause)
            timerStore.beendePause();
        else
            setze(START);
    };
    const fokusMin = manuPause && manu.modus === "fokus" ? Math.round(manu.gearbeitetMs / 60_000) : 0;
    const daten = erfolg === "fehler" ? null : erfolg;
    return (_jsxs(Dialog, { ref: flaeche, portal: true, schleier: false, fangTasten: true, className: "pause-flaeche", label: "Pause", "data-testid": "pause-flaeche", fokusAuf: flaeche, onClick: beende, onSchliessen: beende, children: [_jsx(PausenBaum, { fortschritt: fortschritt }), _jsxs("p", { className: "pause-rest", role: "timer", "aria-live": "off", children: ["Pause \u00B7 noch ", restText(restMs)] }), fokusMin > 0 && (_jsxs("p", { className: "pause-fokus-info", children: [fokusMin, " min Fokus \u2192 ", Math.round(manu.pauseZielMs / 60_000), " min Pause"] })), _jsxs("div", { role: "status", className: "pause-erfolg", children: [daten && (_jsxs(_Fragment, { children: [_jsx("p", { className: "pause-satz", children: daten.satz ?? "Zeit zum Durchatmen." }), _jsxs("p", { className: "pause-allein", children: [daten.allein, " allein heute"] })] })), erfolg === "fehler" && _jsx("p", { className: "pause-satz", children: "Dein Fortschritt konnte gerade nicht geladen werden." })] }), _jsxs("button", { type: "button", className: "pause-knopf", children: ["Pause beenden", _jsx("kbd", { children: "Esc" })] })] }));
}
