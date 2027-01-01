import { useState, useSyncExternalStore } from "react";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { plan } from "./lektion";
import { RECHENWEG_VERGLEICHEN, stillerModus, uebungApi, useAnsatz, useStillerModus } from "./uebung";

/**
 * "Rechnen: selbst / nur zeigen" and the device-local quiet mode switch in the header of the active
 * solution tile and the covered solution box while the exercise runs (0.7, A8; 0.8, F5, point 3;
 * 0.9, SM1990: in flow so it never covers title or margin note). Once only, as in the design: while
 * the question is open the cover carries it (`amKasten`), not the old solution.
 */
export function UebungSelbst({ brett, amKasten = false }: { brett: string; amKasten?: boolean }) {
  const [sprache] = useAppSprache();
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const offen = !!useAnsatz(brett)?.offen;
  const still = useStillerModus();
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const [keinTutor, setKeinTutor] = useState(false);
  if (s?.ablauf !== "uebung" || s.fertig || offen !== amKasten) return null;
  const knoepfe = [
    [
      true,
      uebersetze(sprache, "selbst", "myself"),
      uebersetze(
        sprache,
        "Ich rechne selbst, der Tutor zeigt danach die Zeile zum Vergleich",
        "I solve it myself, then the tutor shows the line for comparison",
      ),
    ],
    [
      false,
      uebersetze(sprache, "nur zeigen", "show only"),
      uebersetze(
        sprache,
        "Der Tutor zeigt, was zu rechnen ist, und nennt gleich das Ergebnis",
        "The tutor shows what to calculate and gives the result directly",
      ),
    ],
  ] as const;
  return (
    <span className="uebung-selbst" role="group" aria-label={uebersetze(sprache, "Rechnen", "Calculation")} onPointerDown={(e) => e.stopPropagation()}>
      {uebersetze(sprache, "Rechnen", "Calculate")}
      {knoepfe.map(([wert, text, titel]) => (
        <button key={String(wert)} type="button" aria-pressed={s.selbst === wert} title={titel} onClick={() => void uebungApi.selbst(brett, wert).catch(() => {})}>
          {text}
        </button>
      ))}
      <Schalter
        an={still}
        onWechsel={(an) => {
          setKeinTutor(false);
          stillerModus.setze(an);
        }}
      >
        {uebersetze(sprache, "Stiller Modus", "Quiet mode")}
      </Schalter>
      {still && (
        <>
          <span className="uebung-still-status" role="status">
            {uebersetze(sprache, "Stiller Rechen-Modus: Tutor wartet", "Quiet mode: tutor is waiting")}
          </span>
          <button
            type="button"
            className="uebung-still-vergleichen"
            title={uebersetze(sprache, "Eigenen Rechenweg jetzt mit dem Tutor vergleichen", "Compare your work with the tutor now")}
            disabled={laeuft}
            onClick={() => setKeinTutor(!sendeAnTutor({ aktion: "weiter", text: RECHENWEG_VERGLEICHEN }))}
          >
            {uebersetze(sprache, "Rechenweg vergleichen", "Compare steps")}
          </button>
          {keinTutor && (
            <span className="uebung-still-status" role="status">
              {uebersetze(sprache, "Der Tutor ist hier gerade nicht da.", "The tutor is not open right now.")}
            </span>
          )}
        </>
      )}
    </span>
  );
}
