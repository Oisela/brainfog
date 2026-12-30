import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useVault } from "../vault";
import { steuerungLage, type Empfehlung } from "./api";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen, zielName } from "./ziel";
import "./steuerung.css";

/** The one thing a result moved up, as a calm line on "Heute". Nothing without a result. */
export function UebenZeile() {
  const [sprache] = useAppSprache();
  const { vault } = useVault();
  const { oeffne } = useZielOeffnen();
  const [erste, setErste] = useState<Empfehlung | null>(null);

  useEffect(() => {
    let aktuell = true;
    // A convenience: if it cannot be read, "Heute" still works.
    steuerungLage(null).then(
      (l) => aktuell && setErste(l.naechstes[0] ?? null),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root]);

  const name = erste && zielName(erste.ziel);
  if (!erste || !name) return null;
  return (
    <p className="ueben-zeile klein" data-testid="ueben-zeile">
      <button className="verweis" onClick={() => void oeffne(erste.ziel)}>
        {uebersetze(sprache, "Üben", "Practice")} · <Formeltext text={name} />
      </button>
      {erste.warum && <span className="gedaempft"> {erste.warum}</span>}
    </p>
  );
}
