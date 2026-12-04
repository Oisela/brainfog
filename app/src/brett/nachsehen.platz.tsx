import { useVerlauf } from "./api";
import { nachsehen } from "./block";
import { Zeichen } from "./Zeichen";
import { fuelle, type Plaetze } from "../design/steckplatz";

/** Long enough that the ring does not fade while the question is open; it goes when the question closes. */
const BIS_RICHTIG = 3_600_000;

/**
 * After a wrong answer to a check question (0.7, A4, test point 6) a ring where to look
 * (`nachsehen`), without telling the answer; gone once it is answered right or skipped.
 */
export function Nachsehen({ stand, kisten }: Plaetze["ebene"]) {
  const stelle = nachsehen(useVerlauf(stand.id));
  return stelle ? (
    <Zeichen key={JSON.stringify(stelle)} zeiger={[{ art: "kreis", stelle, farbe: "accent" }]} kisten={kisten} elemente={stand.elemente} dauer={BIS_RICHTIG} />
  ) : null;
}

fuelle("ebene", Nachsehen);
