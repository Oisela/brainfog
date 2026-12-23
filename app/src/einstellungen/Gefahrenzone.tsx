import { useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { lokaleEinstellungenZuruecksetzen, onboardingNeuStarten } from "./lokalZuruecksetzen";
import { fehlerText } from "./meldungen";
import { Zeile } from "./Zeile";
import "./zuruecksetzen.css";

const WORT = "ZURÜCKSETZEN";

/** Settings › Dateien & Daten: run the first start again, and reset what this device remembers. */
export function Gefahrenzone() {
  const [offen, setOffen] = useState(false);
  const [wort, setWort] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const wortRef = useRef<HTMLInputElement>(null);

  // On success the page reloads, so only a failure gives the buttons back.
  async function los(aktion: () => Promise<void>) {
    setLaeuft(true);
    setFehler(null);
    try {
      await aktion();
    } catch (e) {
      setOffen(false);
      setFehler(fehlerText(e));
      setLaeuft(false);
    }
  }

  return (
    <>
      <section aria-labelledby="h-einrichtung">
        <h2 id="h-einrichtung">Einrichtung</h2>
        <Zeile
          name="Geführte Einrichtung"
          hilfe="Führt dich noch einmal durch Vaults, Cortex-Ordner und Claude. Deine Dateien, dein Lernstand und deine Einstellungen bleiben."
        >
          <button type="button" disabled={laeuft} onClick={() => void los(onboardingNeuStarten)}>
            Einrichtung (Onboarding) erneut starten
          </button>
        </Zeile>
      </section>
      <section className="gefahrenzone" aria-labelledby="h-gefahrenzone">
        <h2 id="h-gefahrenzone">Gefahrenzone</h2>
        <Zeile
          name="Lokale App-Einstellungen"
          hilfe="Setzt die App auf diesem Gerät auf ihre Standardwerte zurück. Das lässt sich nicht rückgängig machen."
        >
          <button
            type="button"
            className="gefahr"
            disabled={laeuft}
            onClick={() => {
              setWort("");
              setOffen(true);
            }}
          >
            Lokale App-Einstellungen zurücksetzen …
          </button>
        </Zeile>
        {fehler && (
          <p className="fehler klein" role="alert">
            {fehler}
          </p>
        )}
      </section>
      {offen && (
        <Dialog aria-labelledby="gz-titel" fokusAuf={wortRef} onSchliessen={() => setOffen(false)} portal>
          <form
            className="gefahrenzone-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              if (wort.trim() === WORT && !laeuft) void los(lokaleEinstellungenZuruecksetzen);
            }}
          >
            <h2 id="gz-titel">Lokale App-Einstellungen zurücksetzen?</h2>
            <p>Auf diesem Gerät geht zurück auf Standard:</p>
            <ul>
              <li>Darstellung, App-Sprache, Breiten, offene Tabs und zuletzt besuchte Seiten</li>
              <li>Schreibhilfen, Stift, Übungen, Tutor, Stimme, Mikrofon und Kamera</li>
              <li>Feedback teilen, Entwickler-Modus und Inspektor (wieder aus)</li>
              <li>Stand der Einrichtung und schon gesehene Hinweise</li>
            </ul>
            <p>
              Bleibt: alle Dateien in deinen Vaults, dein Lernstand, Handschrift und Entwürfe, Verbindungen, Sync und die
              API-Schlüssel im Schlüsselbund.
            </p>
            <p className="klein gedaempft">Danach lädt die App neu und öffnet die Einrichtung.</p>
            <p>
              <label htmlFor="gz-wort">
                Tippe zum Bestätigen <strong>{WORT}</strong>
              </label>
            </p>
            <input
              id="gz-wort"
              ref={wortRef}
              autoComplete="off"
              spellCheck={false}
              value={wort}
              onChange={(e) => setWort(e.target.value)}
            />
            <p className="zuruecksetzen-knoepfe">
              <button type="button" onClick={() => setOffen(false)}>
                Abbrechen
              </button>
              <button type="submit" className="gefahr" disabled={wort.trim() !== WORT || laeuft}>
                Zurücksetzen
              </button>
            </p>
          </form>
        </Dialog>
      )}
    </>
  );
}
