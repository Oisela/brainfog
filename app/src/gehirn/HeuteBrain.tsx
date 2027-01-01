import { useEffect, useMemo, useState } from "react";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import { gehirnAnsicht } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { Sternbild, type Rand } from "./Sternbild";

/**
 * The constellation for the sky of "Heute": it loads its data itself and fits any container with
 * a size, whose height is its own business. `rand` keeps the picture clear of what lies on top.
 */
export function HeuteBrain({ rand }: { rand?: Rand }) {
  const [sprache] = useAppSprache();
  const { vault } = useVault();
  const { oeffneKnoten } = useNavigation();
  const [daten, setDaten] = useState<GehirnAnsicht | null>(null);
  const [fehler, setFehler] = useState(false);
  const [auswahl, setAuswahl] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    setDaten(null);
    setFehler(false);
    setAuswahl(null);
    gehirnAnsicht().then(
      (a) => aktuell && setDaten(a),
      () => aktuell && setFehler(true),
    );
    return () => {
      aktuell = false;
    };
  }, [vault.id]);

  const aussagen = useMemo(() => daten?.knoten.filter((k) => k.wissen) ?? [], [daten]);

  if (fehler) {
    return (
      <div className="sternbild sternbild-leer" data-testid="sternbild-fehler">
        <p>{uebersetze(sprache, "Das Brain lässt sich gerade nicht laden.", "Could not load the Brain right now.")}</p>
      </div>
    );
  }
  if (!daten) return <div className="sternbild" aria-busy="true" />;
  return (
    <Sternbild
      daten={daten}
      knoten={aussagen}
      auswahl={auswahl}
      onWaehle={setAuswahl}
      rand={rand}
      mehr={{ text: uebersetze(sprache, "Im Gehirn öffnen", "Open in Brain"), onKlick: oeffneKnoten }}
      schlank
    />
  );
}
