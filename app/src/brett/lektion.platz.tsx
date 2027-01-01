import { useSyncExternalStore } from "react";
import { Text } from "./karten";
import { abonniereDran, plan, planDran, vorschlagSchritte } from "./lektion";
import { PunkteFrei } from "./PunkteLeiste";
import { tutorBrett } from "./seite";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { istVerdeckteRunde } from "../tutor/frei/verdeckt";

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
  return brett && !freiSteuerung.laeuft() && planDran(brett) === "vorschlag"
    ? (freiSteuerung
        .zustand()
        .stand?.verlauf?.filter((e) => !istVerdeckteRunde(e.frage))
        .at(-1)?.antwort ?? null)
    : null;
};

/**
 * A big topic in free mode (0.7, A5, test point 12): the tutor window opens with his steps; Enter
 * makes them the plan, and the window is small again, only the dots stay.
 */
export function PlanVorschlag({ ansicht }: Plaetze["inhalt"]) {
  const [sprache] = useAppSprache();
  const text = useSyncExternalStore(abonniereDran, vorschlag);
  if (ansicht !== "tutor" || !text) return null;
  const schritte = vorschlagSchritte(text);
  return (
    <div className="frage-offen plan-vorschlag" data-testid="plan-vorschlag">
      <p className="frage-kopf">
        {pl(
          sprache,
          schritte.length,
          "Daraus mache ich 1 Schritt",
          `Daraus mache ich ${schritte.length} Schritte`,
          "I'll turn this into 1 step",
          `I'll turn this into ${schritte.length} steps`,
        )}
      </p>
      <ol>
        {schritte.map((t, i) => (
          <li key={i}>
            <Text text={t} />
          </li>
        ))}
      </ol>
      <p className="gedaempft klein">
        {uebersetze(
          sprache,
          "Passt das? Enter. Oder sag, was anders sein soll.",
          "Looks good? Press Enter. Or say what should be different.",
        )}
      </p>
    </div>
  );
}

fuelle("inhalt", PlanVorschlag);
fuelle("ueber", FreiPunkte);
