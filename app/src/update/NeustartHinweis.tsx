import { neuStarten, useNeustart } from "./neustart";
import "./UpdateBereich.css";

/** Says that the app restarts after an update, and what to do if it does not. */
export default function NeustartHinweis() {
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
      <h2 id="neustart-titel">{haengt ? "App bitte manuell neu öffnen" : "Brainfog startet neu …"}</h2>
      {haengt ? (
        <>
          <p>
            Die neue Version ist installiert, aber der automatische Neustart hat nicht geklappt. Versuch es noch einmal,
            oder schließ das Fenster und öffne Brainfog neu.
          </p>
          <div className="ub-knoepfe">
            <button type="button" className="primaer" onClick={() => void neuStarten()}>
              Jetzt neu starten
            </button>
          </div>
        </>
      ) : (
        <p>Die neue Version ist installiert. Das Fenster schließt sich gleich und öffnet sich wieder.</p>
      )}
    </section>
  );
}
