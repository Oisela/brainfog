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

export const GLASBOX_AUTO_FEEDBACK_KEY = "lern.glasbox.autoFeedback";

const autoFeedbackBeobachter = new Set<() => void>();

/** Automatic silent technical feedback on hard Glasbox anomalies (default ON while inspector is active). */
export function leseGlasboxAutoFeedback(): boolean {
  return lies(GLASBOX_AUTO_FEEDBACK_KEY) !== "0";
}

export function setzeGlasboxAutoFeedback(an: boolean): void {
  schreib(GLASBOX_AUTO_FEEDBACK_KEY, an ? "1" : "0");
  autoFeedbackBeobachter.forEach((b) => b());
}

function abonniereAutoFeedback(b: () => void): () => void {
  autoFeedbackBeobachter.add(b);
  return () => autoFeedbackBeobachter.delete(b);
}

export function useGlasboxAutoFeedback(): boolean {
  return useSyncExternalStore(abonniereAutoFeedback, leseGlasboxAutoFeedback, () => true);
}

