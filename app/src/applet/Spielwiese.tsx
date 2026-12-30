import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { AppletRahmen } from "./AppletRahmen";
import type { Farbschema, Teil } from "./protokoll";
import { selbsttest, type SelbsttestErgebnis } from "./selbsttest";
import { testFeder } from "./test-applet";

function aktuellesSchema(): Farbschema {
  return document.documentElement.dataset.theme === "hell" ? "hell" : "dunkel";
}

/** Follows the theme set in the settings (`data-theme` on <html>). */
function useFarbschema(): Farbschema {
  const [schema, setSchema] = useState(aktuellesSchema);
  useEffect(() => {
    const beobachter = new MutationObserver(() => setSchema(aktuellesSchema()));
    beobachter.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => beobachter.disconnect();
  }, []);
  return schema;
}

/**
 * Playground for the applet bridge until the lesson player (L3) exists: the test applet
 * without a wette, plus a test bench for lock, hiding and the self test.
 */
export function Spielwiese() {
  const [sprache] = useAppSprache();
  const farbschema = useFarbschema();
  const [sperre, setSperre] = useState(false);
  const [ausblenden, setAusblenden] = useState<Teil[]>([]);
  const [ergebnis, setErgebnis] = useState<SelbsttestErgebnis | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  function schalte(teil: Teil) {
    setAusblenden((a) => (a.includes(teil) ? a.filter((t) => t !== teil) : [...a, teil]));
  }

  async function pruefe() {
    setLaeuft(true);
    setErgebnis(null);
    setErgebnis(await selbsttest(testFeder));
    setLaeuft(false);
  }

  return (
    <section className="ansicht">
      <h1>{uebersetze(sprache, "Spielwiese (nur in der Entwicklungsversion)", "Playground (development build only)")}</h1>
      <p className="gedaempft">
        {uebersetze(
          sprache,
          "Das Test-Federpendel, ohne Wette. Die installierte App zeigt diesen Teil nicht.",
          "The test spring pendulum, without a bet. The installed app does not show this view.",
        )}
      </p>
      <AppletRahmen
        applet={testFeder}
        farbschema={farbschema}
        sperre={sperre}
        ausblenden={ausblenden}
      />
      <details className="applet-pruefstand">
        <summary className="gedaempft">{uebersetze(sprache, "Prüfstand", "Test bench")}</summary>
        <div className="applet-pruefstand-inhalt">
          <label>
            <input type="checkbox" checked={sperre} onChange={(e) => setSperre(e.target.checked)} />{" "}
            {uebersetze(sprache, "Sperre", "Lock")}
          </label>
          <label>
            <input type="checkbox" checked={ausblenden.includes("regler")} onChange={() => schalte("regler")} />{" "}
            {uebersetze(sprache, "Regler ausblenden", "Hide controls")}
          </label>
          <label>
            <input type="checkbox" checked={ausblenden.includes("werte")} onChange={() => schalte("werte")} />{" "}
            {uebersetze(sprache, "Werte ausblenden", "Hide values")}
          </label>
          <button onClick={() => void pruefe()} disabled={laeuft}>
            {uebersetze(sprache, "Selbsttest", "Self-test")}
          </button>
          {ergebnis && (
            <p className="applet-selbsttest" data-ok={ergebnis.ok ? "1" : "0"} role="status">
              {ergebnis.ok
                ? uebersetze(sprache, "Selbsttest bestanden.", "Self-test passed.")
                : uebersetze(
                    sprache,
                    `Selbsttest fehlgeschlagen: ${ergebnis.fehler.join("; ")}`,
                    `Self-test failed: ${ergebnis.fehler.join("; ")}`,
                  )}
            </p>
          )}
        </div>
      </details>
    </section>
  );
}
