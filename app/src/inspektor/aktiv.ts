import { useSyncExternalStore } from "react";
import { lies, schreib } from "../einstellungen/speicher";

export const ENTWICKLER_INSPEKTOR_KEY = "lern.entwicklerInspektor";

const beobachter = new Set<() => void>();

/** Reads whether the developer inspector is enabled (strictly off by default). */
export function leseInspektorAktiv(): boolean {
  return lies(ENTWICKLER_INSPEKTOR_KEY) === "1";
}

export function setzeInspektorAktiv(an: boolean): void {
  schreib(ENTWICKLER_INSPEKTOR_KEY, an ? "1" : "0");
  beobachter.forEach((b) => b());
}

function abonniere(b: () => void): () => void {
  beobachter.add(b);
  return () => beobachter.delete(b);
}

/** Its own file, so the header can follow the switch without loading the inspector panel. */
export function useInspektorAktiv(): boolean {
  return useSyncExternalStore(abonniere, leseInspektorAktiv, () => false);
}
