import { lazy, Suspense, useSyncExternalStore } from "react";
import { lektionFenster } from "./lektion";
import { tutorBrett } from "./seite";

const LektionFenster = lazy(() => import("./LektionFenster").then((m) => ({ default: m.LektionFenster })));
const UebungFenster = lazy(() => import("./UebungFenster").then((m) => ({ default: m.UebungFenster })));

const brettId = () => tutorBrett.zustand()?.brett ?? null;

/**
 * The windows "Lektion erstellen" and "Übung starten", mounted in the shell and not in the head of
 * the whiteboard (4. 12.): a preparation put away goes on while he is on another page, and
 * the header brings the window back. VH2: each preparation has its window and its chat, so
 * several run side by side; one is shown, the others stay mounted and put away.
 */
export function StartFenster() {
  const fenster = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.fenster);
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  return (
    <Suspense fallback={null}>
      {fenster.map(({ key, wo }) =>
        wo.uebung ? (
          <UebungFenster key={key} wo={wo} brett={brett} schluessel={key} />
        ) : (
          <LektionFenster key={key} wo={wo} schluessel={key} />
        ),
      )}
    </Suspense>
  );
}
