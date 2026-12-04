import { useState } from "react";
import UpdateBereich from "./UpdateBereich";
import { befundQuittieren, useStartBericht } from "./sicherheit";
import "./UpdateBereich.css";

const GEZEIGT = 5;

/**
 * Shown when the first start of a new version found a vault that does not open, or errors of
 * `lern pruefe` that the version before did not have (S2). Brings both ways back with it.
 */
export default function StartHinweis() {
  const bericht = useStartBericht();
  const [spaeter, setSpaeter] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const befund = bericht?.befund;
  if (!befund || spaeter) return null;

  const quittieren = () => void befundQuittieren().catch((e: unknown) => setFehler(String(e)));
  const n = befund.neue_fehler.length;
  return (
    <section className="start-hinweis" role="alert" aria-labelledby="start-hinweis-titel" data-testid="start-hinweis">
      <h2 id="start-hinweis-titel">Nach dem Update auf v{befund.version} stimmt etwas nicht</h2>
      {befund.vault_fehler !== null ? (
        <p>
          Der Vault lässt sich nicht öffnen: <span className="mono">{befund.vault_fehler}</span>
        </p>
      ) : (
        <>
          <p>
            Die Prüfung (<span className="mono">lern pruefe</span>) meldet {n === 1 ? "einen neuen Fehler" : `${n} neue Fehler`},
            die es vor dem Update nicht gab:
          </p>
          <ul>
            {befund.neue_fehler.slice(0, GEZEIGT).map((f) => (
              <li key={f} className="mono">
                {f}
              </li>
            ))}
            {n > GEZEIGT && <li>… und {n - GEZEIGT} weitere</li>}
          </ul>
        </>
      )}
      <p>Du kannst zur vorigen Version zurück oder den Vault-Stand von vor dem Update zurückholen. Beides fragt vorher nach.</p>
      <UpdateBereich />
      {fehler && <p className="fehler">{fehler}</p>}
      <div className="ub-knoepfe">
        <button type="button" onClick={() => setSpaeter(true)}>
          Später
        </button>
        <button type="button" onClick={quittieren}>
          Passt so, nicht mehr zeigen
        </button>
      </div>
    </section>
  );
}
