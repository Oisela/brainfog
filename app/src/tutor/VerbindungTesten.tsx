import { useState } from "react";
import type { VerbindungenApi } from "./verbindungen";

/** "Verbindung testen" for one connection, with what came back beside it. */
export function VerbindungTesten({ api, id }: { api: VerbindungenApi; id: string }) {
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ text: string; gut: boolean } | null>(null);

  async function teste() {
    setLaeuft(true);
    setErgebnis(null);
    try {
      setErgebnis({ text: `Geht: ${await api.testen(id)}`, gut: true });
    } catch (e) {
      setErgebnis({ text: `Geht nicht: ${String(e)}`, gut: false });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <span className="zeile-knoepfe">
      <button type="button" disabled={laeuft} onClick={() => void teste()}>
        Verbindung testen
      </button>
      {laeuft && <span className="gedaempft klein">Wird getestet …</span>}
      {ergebnis && (
        <span className={ergebnis.gut ? "status status-geloest" : "fehler klein"} role="status">
          {ergebnis.text}
        </span>
      )}
    </span>
  );
}
