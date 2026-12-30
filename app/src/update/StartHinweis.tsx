import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { befundQuittieren, useStartBericht } from "./sicherheit";
import "./UpdateBereich.css";

const UpdateBereich = lazy(() => import("./UpdateBereich"));

const GEZEIGT = 5;

/**
 * Shown when the first start of a new version found a vault that does not open, or errors of
 * `lern pruefe` that the version before did not have (S2). Brings both ways back with it.
 */
export default function StartHinweis() {
  const [sprache] = useAppSprache();
  const bericht = useStartBericht();
  const [spaeter, setSpaeter] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  const befund = bericht?.befund;
  if (!befund || spaeter) return null;

  const quittieren = async () => {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await befundQuittieren();
    } catch (e: unknown) {
      if (lebtRef.current) setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  };
  const n = befund.neue_fehler.length;
  return (
    <section className="start-hinweis" role="alert" aria-labelledby="start-hinweis-titel" data-testid="start-hinweis">
      <h2 id="start-hinweis-titel">
        {uebersetze(
          sprache,
          `Nach dem Update auf v${befund.version} stimmt etwas nicht`,
          `Something looks wrong after updating to v${befund.version}`,
        )}
      </h2>
      {befund.vault_fehler !== null ? (
        <p>
          {uebersetze(sprache, "Der Vault lässt sich nicht öffnen:", "The vault could not be opened:")}{" "}
          <span className="mono">{befund.vault_fehler}</span>
        </p>
      ) : (
        <>
          <p>
            {sprache === "en" ? (
              <>
                The check (<span className="mono">lern pruefe</span>) reports{" "}
                {pl(sprache, n, "einen neuen Fehler", `${n} neue Fehler`, "1 new error", `${n} new errors`)} that did
                not exist before the update:
              </>
            ) : (
              <>
                Die Prüfung (<span className="mono">lern pruefe</span>) meldet{" "}
                {n === 1 ? "einen neuen Fehler" : `${n} neue Fehler`}, die es vor dem Update nicht gab:
              </>
            )}
          </p>
          <ul>
            {befund.neue_fehler.slice(0, GEZEIGT).map((f) => (
              <li key={f} className="mono">
                {f}
              </li>
            ))}
            {n > GEZEIGT && (
              <li>{uebersetze(sprache, `… und ${n - GEZEIGT} weitere`, `… and ${n - GEZEIGT} more`)}</li>
            )}
          </ul>
        </>
      )}
      <p>
        {uebersetze(
          sprache,
          "Du kannst zur vorigen Version zurück oder den Vault-Stand von vor dem Update zurückholen. Beides fragt vorher nach.",
          "You can roll back to the previous version or restore the pre-update vault snapshot. Both ask for confirmation first.",
        )}
      </p>
      <Suspense fallback={null}>
        <UpdateBereich />
      </Suspense>
      {fehler && <p className="fehler">{fehler}</p>}
      <div className="ub-knoepfe">
        <button type="button" disabled={laeuft} onClick={() => setSpaeter(true)}>
          {uebersetze(sprache, "Später", "Later")}
        </button>
        <button type="button" disabled={laeuft} onClick={() => void quittieren()}>
          {uebersetze(sprache, "Passt so, nicht mehr zeigen", "Looks fine, don't show again")}
        </button>
      </div>
    </section>
  );
}
