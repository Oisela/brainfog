import { lektionFenster } from "../brett/lektion";
import { hashFuer } from "../einstellungen/seiten";
import { DevRekorder } from "./DevRekorder";
import "./dev-leiste.css";

const gehe = (ort: string) =>
  document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[aria-label="${ort}"]`)?.click();

/**
 * DEV-only quick-start and session-recorder controls inside the right-side Test-Vault sidebar.
 */
export function DevLeiste() {
  if (!import.meta.env.DEV || import.meta.env.MODE === "test") return null;
  return (
    <div className="dev-leiste" role="group" aria-label="Entwickler-Schnellstart" data-feedback-ui="">
      <div className="dev-gruppe">
        <h4>Schnellstart</h4>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({ uebung: true, theorie: true })}>
          ▶ Übung + Theorie
        </button>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({ uebung: true, theorie: false })}>
          ▶ Übung direkt
        </button>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({})}>
          ▶ Lektion
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("Dateien")}>
          Dateien
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("Tutor")}>
          Tutor
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("Gehirn")}>
          Gehirn (Cortex)
        </button>
        <button type="button" className="varianten-knopf" onClick={() => { window.location.hash = hashFuer("verbindungen"); }}>
          Verbindungen
        </button>
      </div>
      <DevRekorder />
    </div>
  );
}
