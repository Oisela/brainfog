import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { neuStarten, useNeustart } from "./neustart";
import "./UpdateBereich.css";

/** Says that the app restarts after an update, and what to do if it does not. */
export default function NeustartHinweis() {
  const [sprache] = useAppSprache();
  const stand = useNeustart();
  if (stand === null) return null;
  const haengt = stand === "haengt";
  return (
    <section
      className="start-hinweis ruhig"
      role={haengt ? "alert" : "status"}
      aria-labelledby="neustart-titel"
      data-testid="neustart-hinweis"
    >
      <h2 id="neustart-titel">
        {haengt
          ? uebersetze(sprache, "App bitte manuell neu öffnen", "Please reopen the app manually")
          : uebersetze(sprache, "Brainfog startet neu …", "Brainfog is restarting …")}
      </h2>
      {haengt ? (
        <>
          <p>
            {uebersetze(
              sprache,
              "Die neue Version ist installiert, aber der automatische Neustart hat nicht geklappt. Versuch es noch einmal, oder schließ das Fenster und öffne Brainfog neu.",
              "The new version is installed, but automatic restart did not work. Try again, or close the window and reopen Brainfog.",
            )}
          </p>
          <div className="ub-knoepfe">
            <button type="button" className="primaer" onClick={() => void neuStarten()}>
              {uebersetze(sprache, "Jetzt neu starten", "Restart now")}
            </button>
          </div>
        </>
      ) : (
        <p>
          {uebersetze(
            sprache,
            "Die neue Version ist installiert. Das Fenster schließt sich gleich und öffnet sich wieder.",
            "The new version is installed. The window will close shortly and reopen.",
          )}
        </p>
      )}
    </section>
  );
}
