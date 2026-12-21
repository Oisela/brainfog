import { useEffect, useRef, useState } from "react";
import { mikrofonPegel } from "./api";

/** The meter's step: the shell gives the peak since the last call, so this is also the resolution. */
export const PEGEL_MS = 100;
/** Below this the microphone delivers nothing: a working one has a noise floor above it. */
export const KEIN_TON_SCHWELLE = 0.01;
/** How long without any sound until the notice shows (MP1: about three seconds). */
export const KEIN_TON_NACH_MS = 3000;

export interface PegelStand {
  /** The level for the bar, 0 to 1. */
  pegel: number;
  /** Nothing came for the whole wait. */
  keinTon: boolean;
}

/**
 * The rule of the notice, apart from the clock so that it can be tested: a level over the threshold
 * is a sign of life and starts the wait again; the notice shows when none came for `frist` ms since
 * `seit` (the start of the recording or the last sign of life). With `nurBisErstenTon` (Live mode,
 * #2001), once any sound above `schwelle` arrived, later thinking pauses never trigger a false
 * alarm. While `pausiert` is true (e.g. while the tutor is speaking), the wait does not expire.
 */
export function neuerPegelwaechter(
  seit: number,
  schwelle = KEIN_TON_SCHWELLE,
  frist = KEIN_TON_NACH_MS,
  nurBisErstenTon = false,
) {
  let letzter = seit;
  let hatTon = false;
  return (pegel: number, jetzt: number, pausiert = false): PegelStand => {
    if (pegel > schwelle) {
      letzter = jetzt;
      hatTon = true;
    }
    if (pausiert) letzter = jetzt;
    return {
      pegel,
      keinTon: (!nurBisErstenTon || !hatTon) && !pausiert && jetzt - letzter >= frist,
    };
  };
}

const STILL: PegelStand = { pegel: 0, keinTon: false };

/**
 * The level of the microphone while `aktiv` (dictation, live mode, voice feedback), polled from the
 * stream that records. A failing read counts as silence: the recording itself reports real errors.
 */
export function useMikrofonPegel(
  aktiv: boolean,
  lies: () => Promise<number> = mikrofonPegel,
  jetzt: () => number = Date.now,
  stummErlaubt = false,
  nurBisErstenTon = false,
): PegelStand {
  const [stand, setStand] = useState<PegelStand>(STILL);
  const stummRef = useRef(stummErlaubt);
  stummRef.current = stummErlaubt;
  useEffect(() => {
    if (!aktiv) {
      setStand(STILL);
      return;
    }
    const pruefe = neuerPegelwaechter(jetzt(), KEIN_TON_SCHWELLE, KEIN_TON_NACH_MS, nurBisErstenTon);
    let lebt = true;
    let laeuft = false;
    const uhr = setInterval(() => {
      if (laeuft) return;
      laeuft = true;
      lies()
        .then(
          (p) => lebt && setStand(pruefe(p, jetzt(), stummRef.current)),
          () => lebt && setStand(pruefe(0, jetzt(), stummRef.current)),
        )
        .finally(() => {
          laeuft = false;
        });
    }, PEGEL_MS);
    return () => {
      lebt = false;
      clearInterval(uhr);
    };
  }, [aktiv, lies, jetzt, nurBisErstenTon]);
  return stand;
}
