import { useEffect, useState } from "react";
import { whiteboardsListe } from "../brett/api";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { tutorBrett } from "../brett/seite";
import { SymbolBild } from "../design/SymbolBild";
import { useVariante } from "../dev/Variante";
import { ORTE, ortVon, type AnsichtId } from "./ansichten";
import "./reiter-links.css";

/**
 * Proposal (8. 12., concept „geführt“): the places to learn stand on the left instead of in the
 * header, below them the history: every whiteboard he had, newest first, one click opens it again.
 * Off unless switched on in the test-vault strip („reiter: 2“); the header keeps its places then.
 */
export function ReiterLinks({ aktiv, onWaehle }: { aktiv: AnsichtId; onWaehle: (id: AnsichtId) => void }) {
  const an = useVariante("reiter", 2, ["oben", "links mit Verlauf"]) === 1;
  const [verlauf, setVerlauf] = useState<Whiteboard[]>([]);
  useEffect(() => {
    if (!an) return;
    let aus = false;
    whiteboardsListe()
      .then((l) => aus || setVerlauf([...l].sort((a, b) => b.zuletzt.localeCompare(a.zuletzt)).slice(0, 12)))
      .catch(() => {});
    return () => {
      aus = true;
    };
  }, [an, aktiv]);
  if (!an) return null;
  return (
    <nav className="reiter-links" aria-label="Lernen">
      {/* The tutor first, then Home (8. 12.); the rest in the order of the header. */}
      {[...ORTE.filter((o) => o.id === "tutor"), ...ORTE.filter((o) => o.bereich === "lernen" && o.id !== "tutor")].map((o) => (
        <button key={o.id} type="button" className="reiter-ort" aria-current={ortVon(aktiv) === o.id ? "page" : undefined} onClick={() => onWaehle(o.ansicht)}>
          {o.titel}
        </button>
      ))}
      <h2 className="reiter-verlauf-titel">Verlauf</h2>
      <ul className="reiter-verlauf">
        {verlauf.length === 0 && <li className="gedaempft">Noch nichts.</li>}
        {verlauf.map((w) => (
          <li key={w.id}>
            <button
              type="button"
              title={w.titel}
              onClick={() => {
                tutorBrett.setze({ art: "brett", brett: w.id, titel: w.titel });
                onWaehle("tutor");
              }}
            >
              {w.titel}
            </button>
          </li>
        ))}
      </ul>
      {/* The workshop places at the very bottom, apart from the history (8. 12.). */}
      <div className="reiter-unten">
        {ORTE.filter((o) => o.bereich === "werkstatt").map((o) => (
          <button key={o.id} type="button" className="reiter-ort" aria-current={ortVon(aktiv) === o.id ? "page" : undefined} onClick={() => onWaehle(o.ansicht)}>
            {o.symbol && <SymbolBild name={o.symbol} />}
            {o.titel}
          </button>
        ))}
      </div>
    </nav>
  );
}
