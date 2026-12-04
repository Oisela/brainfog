import { useEffect, useState } from "react";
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
      <h1>Spielwiese (nur in der Entwicklungsversion)</h1>
      <p className="gedaempft">Das Test-Federpendel, ohne Wette. Die installierte App zeigt diesen Teil nicht.</p>
      <AppletRahmen
        applet={testFeder}
        farbschema={farbschema}
        sperre={sperre}
        ausblenden={ausblenden}
      />
      <details className="applet-pruefstand">
        <summary className="gedaempft">Prüfstand</summary>
        <div className="applet-pruefstand-inhalt">
          <label>
            <input type="checkbox" checked={sperre} onChange={(e) => setSperre(e.target.checked)} /> Sperre
          </label>
          <label>
            <input type="checkbox" checked={ausblenden.includes("regler")} onChange={() => schalte("regler")} />{" "}
            Regler ausblenden
          </label>
          <label>
            <input type="checkbox" checked={ausblenden.includes("werte")} onChange={() => schalte("werte")} />{" "}
            Werte ausblenden
          </label>
          <button onClick={() => void pruefe()} disabled={laeuft}>
            Selbsttest
          </button>
          {ergebnis && (
            <p className="applet-selbsttest" data-ok={ergebnis.ok ? "1" : "0"} role="status">
              {ergebnis.ok ? "Selbsttest bestanden." : `Selbsttest fehlgeschlagen: ${ergebnis.fehler.join("; ")}`}
            </p>
          )}
        </div>
      </details>
    </section>
  );
}
