import { useEffect, useRef } from "react";
import { tauriBrettApi } from "../brett/api";

/** Wait this long after the last line before reading again: an exercise writes several in a row. */
export const VERLAUF_PAUSE_MS = 800;

/**
 * Calls `neu` after the learning logs changed (a part of an exercise ended, a step was written), so
 * a view that stays beside the tutor in the split stage shows the new numbers at once and not
 * only after the next visit (feedback 5. 12., PF1). The core still computes everything from the
 * logs; this only says when to read again. Without a watched board the core sends nothing and
 * the view keeps what it read on opening.
 */
export function useNachVerlauf(neu: () => void): void {
  const aktuell = useRef(neu);
  aktuell.current = neu;
  useEffect(() => {
    let weg = false;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    tauriBrettApi
      .beiVerlauf(() => {
        clearTimeout(timer);
        timer = setTimeout(() => !weg && aktuell.current(), VERLAUF_PAUSE_MS);
      })
      .then(
        (s) => (weg ? s() : (stop = s)),
        () => {},
      );
    return () => {
      weg = true;
      clearTimeout(timer);
      stop?.();
    };
  }, []);
}
