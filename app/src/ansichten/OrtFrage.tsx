import { useEffect, useState, type FormEvent } from "react";
import { aussenEinstellung, wetterOrtSetzen } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { lies, schreib } from "../einstellungen/speicher";
import { useVault } from "../vault";

/** Set once a place was seen or the question answered: it is asked one time on this device. */
export const ORT_FRAGE_KEY = "lern.ortFrage";

/**
 * Without a place there is no weather. This asks once for a place the person types: the code knows
 * no default place, so nothing goes out until they save one. "Nicht jetzt" stays on this device.
 * Changing the place later goes through the field in the settings.
 */
export function OrtFrage({ onOrt }: { onOrt: () => void }) {
  const { vault } = useVault();
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [eingabe, setEingabe] = useState("");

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

  async function annehmen(e: FormEvent) {
    e.preventDefault();
    const ort = eingabe.trim();
    if (!ort) return;
    setLaeuft(true);
    setMeldung(null);
    try {
      await wetterOrtSetzen(ort);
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
    <form
      className="karte ort-frage"
      aria-label="Ort für das Wetter"
      data-testid="ort-frage"
      onSubmit={(e) => void annehmen(e)}
    >
      <p>
        <label htmlFor="ort-frage-eingabe">Für welchen Ort soll Heute das Wetter zeigen?</label> Die Daten kommen von
        Open-Meteo.
      </p>
      <div className="heute-knoepfe">
        <input
          id="ort-frage-eingabe"
          autoComplete="off"
          placeholder="Ort"
          value={eingabe}
          onChange={(e) => {
            setEingabe(e.target.value);
            setMeldung(null);
          }}
        />
        <button type="submit" className="primaer" disabled={laeuft || !eingabe.trim()}>
          Speichern
        </button>
        <button type="button" className="verweis" onClick={ablehnen}>
          Nicht jetzt
        </button>
      </div>
      {meldung && <p className="klein gedaempft">{meldung}</p>}
    </form>
  );
}
