import { jsx as _jsx } from "react/jsx-runtime";
import { useVerlauf } from "./api";
import { nachsehen } from "./block";
import { Zeichen } from "./Zeichen";
import { fuelle } from "../design/steckplatz";
/** Long enough that the ring does not fade while the question is open; it goes when the question closes. */
const BIS_RICHTIG = 3_600_000;
/**
 * After a wrong answer to a check question (0.7, A4, test point 6) a ring where to look
 * (`nachsehen`), without telling the answer; gone once it is answered right or skipped.
 */
export function Nachsehen({ stand, kisten }) {
    const stelle = nachsehen(useVerlauf(stand.id));
    return stelle ? (_jsx(Zeichen, { zeiger: [{ art: "kreis", stelle, farbe: "accent" }], kisten: kisten, elemente: stand.elemente, dauer: BIS_RICHTIG }, JSON.stringify(stelle))) : null;
}
fuelle("ebene", Nachsehen);
