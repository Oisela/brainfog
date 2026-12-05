import { invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "../einstellungen/speicher";

const KEY = "lern.tempo";
export const TEMPO = { min: 0.5, max: 2, schritt: 0.25 };

const gueltig = (n: number) => (n >= TEMPO.min && n <= TEMPO.max ? n : 1);
let wert = gueltig(Number(lies(KEY)));
const lauscher = new Set<() => void>();
// CSS that moves takes `calc(<time> * var(--tempo-k, 1))`, as in the design (entwuerfe/v0.6/formeln).
const wende = () => document.documentElement.style.setProperty("--tempo-k", String(1 / wert));
if (typeof document !== "undefined") wende();
// The voice of the shell reads the tempo too (TP1): it speaks faster or slower at once, without
// changing its pitch. Only in the app; a plain page has no voice to tell.
const meldeAnKern = () => {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) invoke("tempo_setze", { wert }).catch(() => {});
};
meldeAnKern();

/** How long the pause after a spoken sentence lasts, in ms, before the next step comes: shorter when faster. */
export const PAUSE_NACH_STIMME_MS = 450;
export const pauseNachStimme = (t: number): number => Math.round(PAUSE_NACH_STIMME_MS / t);

/**
 * The one tempo for everything that moves on the whiteboard (0.6): 1 is normal, 2 twice as fast.
 * Waits in code divide by it. Kept per device; the voice hangs on it too (its speed and the pause after a sentence, TP1).
 */
export const tempo = {
  wert: () => wert,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  setze(n: number) {
    wert = gueltig(n);
    schreib(KEY, String(wert));
    wende();
    meldeAnKern();
    for (const l of lauscher) l();
  },
};
