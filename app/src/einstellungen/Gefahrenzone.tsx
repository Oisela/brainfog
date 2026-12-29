import { useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "./appSprache";
import { lokaleEinstellungenZuruecksetzen, onboardingNeuStarten } from "./lokalZuruecksetzen";
import { fehlerText } from "./meldungen";
import { Zeile } from "./Zeile";
import "./zuruecksetzen.css";

/** Settings › Dateien & Daten: run the first start again, and reset what this device remembers. */
export function Gefahrenzone() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const bestaetigungWort = t("ZURÜCKSETZEN", "RESET");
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
      setFehler(fehlerText(e, sprache));
      setLaeuft(false);
    }
  }

  return (
    <>
      <section aria-labelledby="h-einrichtung">
        <h2 id="h-einrichtung">{t("Einrichtung", "Setup")}</h2>
        <Zeile
          name={t("Geführte Einrichtung", "Guided setup")}
          hilfe={t(
            "Führt dich noch einmal durch Vaults, Cortex-Ordner und Claude. Deine Dateien, dein Lernstand und deine Einstellungen bleiben.",
            "Walks you through vaults, Cortex folders, and Claude again. Your files, learning progress, and settings are kept.",
          )}
        >
          <button type="button" disabled={laeuft} onClick={() => void los(onboardingNeuStarten)}>
            {t("Einrichtung (Onboarding) erneut starten", "Restart setup (Onboarding)")}
          </button>
        </Zeile>
      </section>
      <section className="gefahrenzone" aria-labelledby="h-gefahrenzone">
        <h2 id="h-gefahrenzone">{t("Gefahrenzone", "Danger zone")}</h2>
        <Zeile
          name={t("Lokale App-Einstellungen", "Local app settings")}
          hilfe={t(
            "Setzt die App auf diesem Gerät auf ihre Standardwerte zurück. Das lässt sich nicht rückgängig machen.",
            "Resets the app on this device to its default settings. This cannot be undone.",
          )}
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
            {t("Lokale App-Einstellungen zurücksetzen …", "Reset local app settings …")}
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
              if (wort.trim() === bestaetigungWort && !laeuft) void los(lokaleEinstellungenZuruecksetzen);
            }}
          >
            <h2 id="gz-titel">{t("Lokale App-Einstellungen zurücksetzen?", "Reset local app settings?")}</h2>
            <p>{t("Auf diesem Gerät geht zurück auf Standard:", "Reset to defaults on this device:")}</p>
            <ul>
              <li>
                {t(
                  "Darstellung, App-Sprache, Breiten, offene Tabs und zuletzt besuchte Seiten",
                  "Appearance, app language, panel widths, open tabs, and recently visited pages",
                )}
              </li>
              <li>
                {t(
                  "Schreibhilfen, Stift, Übungen, Tutor, Stimme, Mikrofon und Kamera",
                  "Writing aids, stylus, exercises, tutor, voice, microphone, and camera",
                )}
              </li>
              <li>
                {t(
                  "Feedback teilen, Entwickler-Modus und Inspektor (wieder aus)",
                  "Feedback sharing, developer mode, and inspector (turned back off)",
                )}
              </li>
              <li>
                {t(
                  "Stand der Einrichtung und schon gesehene Hinweise",
                  "Setup state and previously dismissed notices",
                )}
              </li>
            </ul>
            <p>
              {t(
                "Bleibt: alle Dateien in deinen Vaults, dein Lernstand, Handschrift und Entwürfe, Verbindungen, Sync und die API-Schlüssel im Schlüsselbund.",
                "Kept: all files in your vaults, your learning progress, handwriting and drafts, connections, sync, and API keys in the keychain.",
              )}
            </p>
            <p className="klein gedaempft">
              {t("Danach lädt die App neu und öffnet die Einrichtung.", "The app will then reload and open setup.")}
            </p>
            <p>
              <label htmlFor="gz-wort">
                {t("Tippe zum Bestätigen ", "Type ")}
                <strong>{bestaetigungWort}</strong>
                {t("", " to confirm")}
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
                {t("Abbrechen", "Cancel")}
              </button>
              <button type="submit" className="gefahr" disabled={wort.trim() !== bestaetigungWort || laeuft}>
                {t("Zurücksetzen", "Reset")}
              </button>
            </p>
          </form>
        </Dialog>
      )}
    </>
  );
}
