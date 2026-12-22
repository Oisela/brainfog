import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { pdfOrdnerEntfernen, pdfOrdnerListe } from "../api";
import { Hilfe } from "../design/Hilfe";
import { textAbgleich } from "./abgleich";

function abgleichText(s: ReturnType<typeof textAbgleich.stand>): string {
  if (s.fehler) return `Texte lassen sich gerade nicht lesen: ${s.fehler}`;
  if (s.laeuft) return s.gesamt ? `Liest Texte für die Suche: ${s.fertig} von ${s.gesamt}` : "Sucht neue PDFs …";
  if (s.fertig < s.gesamt) return `Angehalten bei ${s.fertig} von ${s.gesamt}.`;
  return "Die Texte aller PDFs sind gelesen.";
}

/**
 * Settings › Dateien: reading the text of the PDFs for the tutor's `suche`. The vaults above are
 * the PDF folders now (`pdf::alle_ordner`); folders chosen before 0.5 are listed here and still
 * count until removed. Nothing of them goes into the vault.
 */
export function PdfOrdner() {
  const [liste, setListe] = useState<string[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const stand = useSyncExternalStore(textAbgleich.abonniere, textAbgleich.stand);
  const aktivRef = useRef(true);
  const ladeNrRef = useRef(0);

  const laden = useCallback(() => {
    const nr = ++ladeNrRef.current;
    return pdfOrdnerListe().then(
      (l) => {
        if (aktivRef.current && ladeNrRef.current === nr) setListe(l);
      },
      (e) => {
        if (aktivRef.current && ladeNrRef.current === nr) setFehler(String(e));
      },
    );
  }, []);

  useEffect(() => {
    aktivRef.current = true;
    void laden();
    return () => {
      aktivRef.current = false;
      ladeNrRef.current += 1;
    };
  }, [laden]);

  async function machen(f: () => Promise<void>) {
    setFehler(null);
    try {
      await f();
      if (!aktivRef.current) return;
      await laden();
      if (!aktivRef.current) return;
      void textAbgleich.starte();
    } catch (e) {
      if (aktivRef.current) setFehler(String(e));
    }
  }

  return (
    <section id="e-pdf" aria-labelledby="h-pdf">
      <h2 id="h-pdf">
        <Hilfe
          name="Texte der PDFs"
          text="Die PDFs deiner Vaults bleiben, wo sie sind; die App liest nur ihren Text für die Suche des Tutors. Altprüfungen, die du zurückhältst, liest sie nicht. Unter Windows lädt Drive für Desktop dabei jede Datei herunter, bei einem ganzen Uni-Ordner viele Gigabyte; wähle dort die Ordner, die du brauchst, oder stell sie in Drive auf „Offline verfügbar“."
        >
          Texte der PDFs
        </Hilfe>
      </h2>
      {liste && liste.length > 0 && (
        <p className="gedaempft klein">Früher gewählte PDF-Ordner, sie zählen weiter mit:</p>
      )}
      {liste && liste.length > 0 && (
        <ul className="pdf-ordner-liste">
          {liste.map((o) => (
            <li key={o}>
              <span className="mono pfad">{o}</span>{" "}
              <button aria-label={`${o} entfernen`} onClick={() => void machen(() => pdfOrdnerEntfernen(o))}>
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      {liste && (
        <p className="gedaempft klein">
          {abgleichText(stand)}{" "}
          {stand.laeuft ? (
            <button onClick={() => textAbgleich.stoppe()}>Anhalten</button>
          ) : (
            <button onClick={() => void textAbgleich.starte()}>Jetzt lesen</button>
          )}
        </p>
      )}
      {fehler && <p className="fehler klein">{fehler}</p>}
    </section>
  );
}
