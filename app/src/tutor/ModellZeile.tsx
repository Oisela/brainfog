import type { Modellmeldung } from "./typen";
import { AUFWAND_TEXT } from "./gefuehrt/aufwand";

/**
 * One small muted list item under an answer: the model the connection reported (MA1), not the one chosen,
 * and a short note when they differ. The compare is made in the core (`lern_core::modellmeldung`).
 */
export function ModellZeile({ meldung }: { meldung: Modellmeldung | null | undefined }) {
  if (!meldung) return null;
  // The live mode sends no effort: nothing to show then.
  const aufwand = meldung.aufwand ? (AUFWAND_TEXT[meldung.aufwand] ?? meldung.aufwand) : "";
  return (
    <li className="tutor-modell klein gedaempft" data-testid="modell-zeile">
      <span className="mono">{meldung.gemeldet ?? "Modell unbekannt"}</span>
      {aufwand && ` · Aufwand ${aufwand.toLowerCase()} (gesendet)`}
      {meldung.weicht_ab && (
        <span role="status">{` · Gewählt war ${meldung.gewaehlt}, geantwortet hat ${meldung.gemeldet}.`}</span>
      )}
    </li>
  );
}
