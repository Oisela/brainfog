// The clock of the breaks, as a pure step: what it counts and when it turns over, without timers
// or the DOM. It only lives in this window, so it is no learning data: what stays of a break is
// the `lernpause` line in the log, written by the core. The lengths come from the core as well.
export const START = { phase: "arbeit", arbeitMs: 0, ruheMs: 0 };
/** A longer step is a sleeping laptop, not learning. */
export const MAX_SCHRITT_MS = 5000;
export function schritt(uhr, dtMs, lernt, laengen) {
    if (!laengen)
        return START;
    if (uhr.phase === "pause") {
        const vorbeiMs = uhr.vorbeiMs + dtMs;
        return vorbeiMs >= laengen.pauseMs ? START : { phase: "pause", vorbeiMs };
    }
    if (lernt) {
        const arbeitMs = uhr.arbeitMs + Math.min(dtMs, MAX_SCHRITT_MS);
        return arbeitMs >= laengen.arbeitMs ? { phase: "pause", vorbeiMs: 0 } : { phase: "arbeit", arbeitMs, ruheMs: 0 };
    }
    const ruheMs = uhr.ruheMs + dtMs;
    return ruheMs >= laengen.pauseMs ? START : { ...uhr, ruheMs };
}
/** "4:07" */
export function restText(restMs) {
    const sekunden = Math.max(0, Math.ceil(restMs / 1000));
    return `${Math.floor(sekunden / 60)}:${String(sekunden % 60).padStart(2, "0")}`;
}
