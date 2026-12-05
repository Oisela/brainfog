import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState, useSyncExternalStore } from "react";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import { beobachteFeedback, feedbackLage } from "./anfrage";
import { FEEDBACK_UI } from "./markierung";
import { MAX_MS, mmss, sprachFeedback } from "./sprachFeedback";
/**
 * "Aufnahme läuft" with the running time and a stop button, in the bottom right corner of every
 * view while a voice feedback records (SF1). Part of the feedback UI: clicks on it are no trace
 * lines and the screenshot leaves it out.
 */
export function SprachFeedbackAnzeige({ sf = sprachFeedback }) {
    const z = useSyncExternalStore(sf.abonniere, sf.zustand);
    const { bereit } = useSyncExternalStore(beobachteFeedback, feedbackLage);
    const [, tick] = useState(0);
    useEffect(() => {
        if (bereit)
            void sf.rette();
    }, [bereit, sf]);
    useEffect(() => {
        if (z.phase !== "laeuft")
            return;
        const uhr = window.setInterval(() => tick((n) => n + 1), 1000);
        return () => window.clearInterval(uhr);
    }, [z.phase]);
    if (z.phase === "ruhe" && !z.meldung)
        return null;
    const ui = { [FEEDBACK_UI]: "" };
    const sek = z.seit === null ? 0 : Math.floor((Date.now() - z.seit) / 1000);
    return (_jsxs("div", { className: "sprach-feedback", role: "status", "data-testid": "sprach-feedback", ...ui, children: [z.phase === "startet" && _jsx("span", { children: "Mikrofon startet \u2026" }), z.phase === "laeuft" && (_jsxs(_Fragment, { children: [_jsx("span", { className: "sprach-feedback-punkt", "aria-hidden": "true" }), _jsxs("span", { children: ["Aufnahme l\u00E4uft ", _jsx("span", { className: "sprach-feedback-zeit", children: mmss(sek) }), _jsxs("span", { className: "gedaempft", children: [" / ", mmss(MAX_MS / 1000)] })] }), _jsx(MikrofonPegel, {}), _jsx("button", { type: "button", className: "primaer", onClick: () => void sf.stoppe(), children: "Stopp" }), _jsx("button", { type: "button", title: "Aufnahme verwerfen", onClick: () => void sf.breche(), children: "Verwerfen" })] })), z.phase === "speichert" && _jsx("span", { children: "Wird aufgeschrieben und gespeichert \u2026" }), z.phase === "ruhe" && z.meldung && (_jsx("span", { className: z.meldung.art === "fehler" ? "sprach-feedback-fehler" : undefined, children: z.meldung.text }))] }));
}
