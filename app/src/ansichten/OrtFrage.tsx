import { useEffect, useState } from "react";
import { aussenEinstellung, wetterOrtSetzen } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { lies, schreib } from "../einstellungen/speicher";
import { useVault } from "../vault";

/** Set once a place was seen or the question answered: it is asked one time on this device. */
export const ORT_FRAGE_KEY = "lern.ortFrage";
const VORSCHLAG = "Wien";

/**
 * Without a place there is no weather. This asks once, and only a click sends anything out; "Nicht
 * jetzt" stays on this device. Any other place goes through the field in the settings.
 */
export function OrtFrage({ onOrt }: { onOrt: () => void }) {
  const { vault } = useVault();
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);

  useEffect(() => {
    if (lies(ORT_FRAGE_KEY)) return;
    let aktuell = true;
    aussenEinstellung().then(
      (e) => {
        if (!aktuell) return;
        if (e.wetter_ort) schreib(ORT_FRAGE_KEY, "erledigt");
        else setOffen(true);
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root]);

  async function annehmen() {
    setLaeuft(true);
    setMeldung(null);
    try {
      await wetterOrtSetzen(VORSCHLAG);
      schreib(ORT_FRAGE_KEY, "erledigt");
      setOffen(false);
      onOrt();
    } catch (e) {
      // No alarm: the question simply stays until there is a connection.
      setMeldung(fehlerText(e));
    } finally {
      setLaeuft(false);
    }
  }

  function ablehnen() {
    schreib(ORT_FRAGE_KEY, "nein");
    setOffen(false);
  }

  if (!offen) return null;
  return (
    <div className="karte ort-frage" role="group" aria-label="Ort für das Wetter" data-testid="ort-frage">
      <p>Soll Heute das Wetter für {VORSCHLAG} zeigen? Die Daten kommen von Open-Meteo.</p>
      <div className="heute-knoepfe">
        <button className="primaer" disabled={laeuft} onClick={() => void annehmen()}>
          Ja, {VORSCHLAG}
        </button>
        <button className="verweis" onClick={ablehnen}>
          Nicht jetzt
        </button>
      </div>
      {meldung && <p className="klein gedaempft">{meldung}</p>}
    </div>
  );
}
