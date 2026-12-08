import { fuelle, type Plaetze } from "../design/steckplatz";
import { usePlanStand } from "./lektion";
import "./gang.css";

// NO8: a fixed tile of a lesson stays blurred while its thinking question waits; the tutor
// uncovers it (`kachel_zeigen`) or a right answer does. Which tiles are covered the core reads
// from the log (`plan::gang`, `WegPunkt.gang`); here it is only drawn.

/** The main tiles to veil: those whose thinking question is asked and not yet uncovered. */
export function verdeckte(schritte: { weg?: { hauptkachel?: string; gang?: { denkfrage: boolean; aufgedeckt: boolean } } }[]): string[] {
  return schritte.flatMap((s) => (s.weg?.hauptkachel && s.weg.gang?.denkfrage && !s.weg.gang.aufgedeckt ? [s.weg.hauptkachel] : []));
}

export function Verdeckt({ stand, kisten }: Plaetze["ebene"]) {
  const plan = usePlanStand(stand.id);
  if (plan?.ablauf !== "lektion") return null;
  return (
    <>
      {verdeckte(plan.schritte).map((id) => {
        const k = kisten.get(id);
        return k ? (
          <div key={id} className="gang-schleier" data-testid="gang-schleier" style={{ left: k.x, top: k.y, width: k.b, height: k.h }}>
            <span>Erst die Frage, dann die Kachel.</span>
          </div>
        ) : null;
      })}
    </>
  );
}

fuelle("ebene", Verdeckt);
