import { useSyncExternalStore } from "react";
import { whiteboardsListe } from "./api";
import { Text } from "./karten";
import { abonniereDran, lektionFenster, plan, planDran, vorschlagSchritte } from "./lektion";
import { LektionFenster } from "./LektionFenster";
import { PunkteFrei } from "./PunkteLeiste";
import { tutorBrett } from "./seite";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { SymbolBild } from "../design/SymbolBild";
import { freiSteuerung } from "../tutor/frei/steuerung";

/**
 * "Lektion" in the head of the whiteboard (0.7, A5): the book opens the window with the Cortex of
 * the open board; a file in the Cortex opens it too (`lektionFenster`), and it shows here.
 */
export function LektionKnopf({ brett }: Plaetze["kopf"]) {
  const wo = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.zustand);
  async function oeffne() {
    const cortex = brett ? ((await whiteboardsListe().catch(() => [])).find((w) => w.id === brett)?.cortex ?? null) : null;
    lektionFenster.oeffne({ cortex: cortex || null });
  }
  return (
    <>
      <div className="wb-kopf-teil">
        <button type="button" className="wb-kopf-symbol mit-symbol" aria-label="Lektion" title="Lektion: Quellen, Stil, Start" onClick={() => void oeffne()}>
          <SymbolBild name="buch" />
        </button>
      </div>
      {wo && !wo.uebung && <LektionFenster wo={wo} />}
    </>
  );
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

fuelle("kopf", LektionKnopf);
fuelle("inhalt", PlanVorschlag);
fuelle("ueber", FreiPunkte);
