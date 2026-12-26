import { useSyncExternalStore } from "react";
import type { AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";

const HANS_KEY = "lern.hansZeigen";
const zuhoerer = new Set<() => void>();

/** Whether „Hans zeigen“ is ticked in the gear; off by default. */
export const hansAn = (): boolean => lies(HANS_KEY) === "ja";

export function setzeHans(an: boolean): void {
  schreib(HANS_KEY, an ? "ja" : "nein");
  for (const fn of zuhoerer) fn();
}

export const useHansAn = (): boolean =>
  useSyncExternalStore(
    (fn) => {
      zuhoerer.add(fn);
      return () => void zuhoerer.delete(fn);
    },
    hansAn,
    () => false,
  );

/** The tutor's name at the start of a sentence: „Hans“ only while he is shown. Every visible text takes it from here. */
export function tutorName(sprache: AppSprache = "de"): string {
  if (hansAn()) return "Hans";
  return sprache === "en" ? "The tutor" : "Der Tutor";
}

/** `tutorName` in a component that stays on screen while he ticks „Hans zeigen“. */
export function useTutorName(sprache: AppSprache = "de"): string {
  useHansAn();
  return tutorName(sprache);
}
