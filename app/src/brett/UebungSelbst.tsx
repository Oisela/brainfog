import { useSyncExternalStore } from "react";
import { plan } from "./lektion";
import { uebungApi, useAnsatz } from "./uebung";

/**
 * "Rechnen: selbst / nur zeigen" in the header of the active solution tile and the covered solution
 * box while the exercise runs (0.7, A8; 0.8, F5, point 3: in flow so it never covers title or margin note).
 * Once only, as in the design: while the question is open the cover carries it (`amKasten`), not the old solution.
 */
export function UebungSelbst({ brett, amKasten = false }: { brett: string; amKasten?: boolean }) {
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const offen = !!useAnsatz(brett)?.offen;
  if (s?.ablauf !== "uebung" || s.fertig || offen !== amKasten) return null;
  const knoepfe = [
    [true, "selbst", "Ich rechne selbst, der Tutor zeigt danach die Zeile zum Vergleich"],
    [false, "nur zeigen", "Der Tutor zeigt, was zu rechnen ist, und nennt gleich das Ergebnis"],
  ] as const;
  return (
    <span className="uebung-selbst" role="group" aria-label="Rechnen" onPointerDown={(e) => e.stopPropagation()}>
      Rechnen
      {knoepfe.map(([wert, text, titel]) => (
        <button key={text} type="button" aria-pressed={s.selbst === wert} title={titel} onClick={() => void uebungApi.selbst(brett, wert).catch(() => {})}>
          {text}
        </button>
      ))}
    </span>
  );
}
