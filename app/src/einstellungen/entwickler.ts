import { useCallback, useSyncExternalStore } from "react";
import { lies, loesche, schreib } from "./speicher";

export const ENTWICKLER_MODUS_KEY = "lern.entwickler.modus";
export const ENTWICKLER_MODUS_EVENT = "lern:entwickler-modus";

const beobachter = new Set<() => void>();

function melde() {
  beobachter.forEach((b) => b());
}

/**
 * Developer mode switch (default OFF). Normal users see 0% of the 2-way feedback thread UI,
 * badges, or preview sandboxes while this returns false.
 */
export function istEntwicklerModusAn(): boolean {
  const wert = lies(ENTWICKLER_MODUS_KEY);
  return wert === "an" || wert === "true" || wert === "1";
}

/** Persists the developer mode flag for this device and notifies all listeners immediately. */
export function setzeEntwicklerModus(an: boolean): void {
  if (an) schreib(ENTWICKLER_MODUS_KEY, "an");
  else loesche(ENTWICKLER_MODUS_KEY);
  melde();
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(ENTWICKLER_MODUS_EVENT, { detail: { an } }));
    } catch {
      // CustomEvent unavailable in restricted environments; local listeners already ran.
    }
  }
}

export function beobachteEntwicklerModus(listener: () => void): () => void {
  beobachter.add(listener);
  if (typeof window === "undefined") {
    return () => {
      beobachter.delete(listener);
    };
  }
  const beiEvent = () => listener();
  const beiStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === ENTWICKLER_MODUS_KEY) listener();
  };
  window.addEventListener(ENTWICKLER_MODUS_EVENT, beiEvent);
  window.addEventListener("storage", beiStorage);
  return () => {
    beobachter.delete(listener);
    window.removeEventListener(ENTWICKLER_MODUS_EVENT, beiEvent);
    window.removeEventListener("storage", beiStorage);
  };
}

/** Reactive React hook for the device-local `Entwickler` switch (default OFF). */
export function useEntwicklerModus(): [boolean, (an: boolean) => void] {
  const an = useSyncExternalStore(beobachteEntwicklerModus, istEntwicklerModusAn, () => false);
  const setzen = useCallback((wert: boolean) => setzeEntwicklerModus(wert), []);
  return [an, setzen];
}
