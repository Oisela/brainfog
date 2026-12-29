import { useEffect, useRef, useState } from "react";
import type { VerbindungenApi } from "./verbindungen";

type Props = (
  | { api: VerbindungenApi; id: string }
  | { testen: () => Promise<string> }
) & {
  disabled?: boolean;
  resetKey?: string;
  onGeprueft?: (gut: boolean) => void;
};

/** "Verbindung testen" for one connection (saved or unsaved key), with what came back beside it. */
export function VerbindungTesten(props: Props) {
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ text: string; gut: boolean } | null>(null);
  const laufRef = useRef(0);

  useEffect(() => {
    laufRef.current += 1;
    setLaeuft(false);
    setErgebnis(null);
  }, [props.resetKey]);

  useEffect(() => {
    return () => {
      laufRef.current += 1;
    };
  }, []);

  async function teste() {
    const lauf = ++laufRef.current;
    setLaeuft(true);
    setErgebnis(null);
    let gut = false;
    try {
      const antwort = "testen" in props ? await props.testen() : await props.api.testen(props.id);
      gut = true;
      if (lauf === laufRef.current) setErgebnis({ text: `Geht: ${antwort}`, gut: true });
    } catch (e) {
      if (lauf === laufRef.current) setErgebnis({ text: `Geht nicht: ${String(e)}`, gut: false });
    } finally {
      if (lauf === laufRef.current) {
        setLaeuft(false);
        props.onGeprueft?.(gut);
      }
    }
  }

  return (
    <span className="zeile-knoepfe">
      <button type="button" disabled={laeuft || props.disabled} onClick={() => void teste()}>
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
