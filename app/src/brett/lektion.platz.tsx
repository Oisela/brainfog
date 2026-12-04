import { useSyncExternalStore } from "react";
import { Text } from "./karten";
import { abonniereDran, lektionFenster, plan, planDran, vorschlagSchritte } from "./lektion";
import { LektionFenster } from "./LektionFenster";
import { PunkteFrei } from "./PunkteLeiste";
import { tutorBrett } from "./seite";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";

/**
 * The window "Lektion erstellen" (0.7, A5). It is opened from the menu of the plus
 * (`Uebersicht.tsx`, 3. 12.) or by a file in the Cortex (`lektionFenster`). The shell mounts it
 * above every view (LP1), so a run made small goes on while he looks elsewhere.
 */
export function LektionKopf() {
  const wo = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.zustand);
  return wo && !wo.uebung ? <LektionFenster wo={wo} /> : null;
}

const brettId = () => tutorBrett.zustand()?.brett ?? null;

/** The dots of a big topic in free mode, at the end of the line with the sign (0.7, A5, test point 12). */
export function FreiPunkte({ ansicht }: Plaetze["ueber"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  if (ansicht !== "tutor" || !s || s.ablauf !== "frei" || s.fertig) return null;
  return <PunkteFrei stand={s} />;
}

const vorschlag = () => {
  const brett = brettId();
  return brett && !freiSteuerung.laeuft() && planDran(brett) === "vorschlag" ? (freiSteuerung.zustand().stand?.verlauf?.at(-1)?.antwort ?? null) : null;
};

/**
 * A big topic in free mode (0.7, A5, test point 12): the tutor window opens with his steps; Enter
 * makes them the plan, and the window is small again, only the dots stay.
 */
export function PlanVorschlag({ ansicht }: Plaetze["inhalt"]) {
  const text = useSyncExternalStore(abonniereDran, vorschlag);
  if (ansicht !== "tutor" || !text) return null;
  return (
    <div className="frage-offen plan-vorschlag" data-testid="plan-vorschlag">
      <p className="frage-kopf">Daraus mache ich {vorschlagSchritte(text).length} Schritte</p>
      <ol>
        {vorschlagSchritte(text).map((t, i) => (
          <li key={i}>
            <Text text={t} />
          </li>
        ))}
      </ol>
      <p className="gedaempft klein">Passt das? Enter. Oder sag, was anders sein soll.</p>
    </div>
  );
}

fuelle("inhalt", PlanVorschlag);
fuelle("ueber", FreiPunkte);
