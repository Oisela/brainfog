import { lies, schreib } from "../einstellungen/speicher";
const KEY = "lern.tempo";
export const TEMPO = { min: 0.5, max: 2, schritt: 0.25 };
const gueltig = (n) => (n >= TEMPO.min && n <= TEMPO.max ? n : 1);
let wert = gueltig(Number(lies(KEY)));
const lauscher = new Set();
// CSS that moves takes `calc(<time> * var(--tempo-k, 1))`, as in the design (entwuerfe/v0.6/formeln).
const wende = () => document.documentElement.style.setProperty("--tempo-k", String(1 / wert));
if (typeof document !== "undefined")
    wende();
/**
 * The one tempo for everything that moves on the whiteboard (0.6): 1 is normal, 2 twice as fast.
 * Waits in code divide by it. Kept per device; in 0.6.5 the voice hangs on it too.
 */
export const tempo = {
    wert: () => wert,
    abonniere(l) {
        lauscher.add(l);
        return () => {
            lauscher.delete(l);
        };
    },
    setze(n) {
        wert = gueltig(n);
        schreib(KEY, String(wert));
        wende();
        for (const l of lauscher)
            l();
    },
};
