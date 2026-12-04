import { useSyncExternalStore } from "react";
import { lektionFenster } from "./lektion";
import { LektionFenster } from "./LektionFenster";
import { tutorBrett } from "./seite";
import { UebungFenster } from "./UebungFenster";

const brettId = () => tutorBrett.zustand()?.brett ?? null;

/**
 * The windows "Lektion erstellen" and "Übung starten", mounted in the shell and not in the head of
 * the whiteboard (4. 12.): a preparation put away goes on while he is on another page, and
 * the header brings the window back.
 */
export function StartFenster() {
  const wo = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.zustand);
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  if (!wo) return null;
  return wo.uebung ? <UebungFenster wo={wo} brett={brett} /> : <LektionFenster wo={wo} />;
}
