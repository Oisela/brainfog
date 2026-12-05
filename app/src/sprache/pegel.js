import { useEffect, useState } from "react";
import { mikrofonPegel } from "./api";
/** The meter's step: the shell gives the peak since the last call, so this is also the resolution. */
export const PEGEL_MS = 100;
/** Below this the microphone delivers nothing: a working one has a noise floor above it. */
export const KEIN_TON_SCHWELLE = 0.01;
/** How long without any sound until the notice shows (MP1: about three seconds). */
export const KEIN_TON_NACH_MS = 3000;
/**
 * The rule of the notice, apart from the clock so that it can be tested: a level over the threshold
 * is a sign of life and starts the wait again; the notice shows when none came for `frist` ms since
 * `seit` (the start of the recording or the last sign of life).
 */
export function neuerPegelwaechter(seit, schwelle = KEIN_TON_SCHWELLE, frist = KEIN_TON_NACH_MS) {
    let letzter = seit;
    return (pegel, jetzt) => {
        if (pegel > schwelle)
            letzter = jetzt;
        return { pegel, keinTon: jetzt - letzter >= frist };
    };
}
const STILL = { pegel: 0, keinTon: false };
/**
 * The level of the microphone while `aktiv` (dictation, live mode, voice feedback), polled from the
 * stream that records. A failing read counts as silence: the recording itself reports real errors.
 */
export function useMikrofonPegel(aktiv, lies = mikrofonPegel, jetzt = Date.now) {
    const [stand, setStand] = useState(STILL);
    useEffect(() => {
        if (!aktiv) {
            setStand(STILL);
            return;
        }
        const pruefe = neuerPegelwaechter(jetzt());
        let lebt = true;
        const uhr = setInterval(() => {
            lies().then((p) => lebt && setStand(pruefe(p, jetzt())), () => lebt && setStand(pruefe(0, jetzt())));
        }, PEGEL_MS);
        return () => {
            lebt = false;
            clearInterval(uhr);
        };
    }, [aktiv, lies, jetzt]);
    return stand;
}
