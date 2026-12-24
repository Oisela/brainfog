import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { pdfOrdnerEntfernen, pdfOrdnerListe } from "../api";
import { Hilfe } from "../design/Hilfe";
import { enthaelt, normalisiere } from "../lernen/liste";
import { textAbgleich } from "./abgleich";
import "./pdf-ordner.css";

const FILTER_AB_ORDNERN = 4;

function prozentWert(fertig: number, gesamt: number): number {
  if (gesamt <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((fertig / gesamt) * 100)));
}

function abgleichText(s: ReturnType<typeof textAbgleich.stand>): string {
  if (s.fehler) return `Texte lassen sich gerade nicht lesen: ${s.fehler}`;
  if (s.laeuft) return s.gesamt > 0 ? "Liest Texte für die Suche" : "Sucht neue PDFs …";
  if (s.fertig < s.gesamt) return "Abgleich angehalten.";
  return "Die Texte aller PDFs sind gelesen.";
}

/**
 * Settings › Dateien: reading the text of the PDFs for the tutor's `suche`. The vaults above are
 * the PDF folders now (`pdf::alle_ordner`); folders chosen before 0.5 are listed here and still
 * count until removed. Nothing of them goes into the vault.
 */
export function PdfOrdner() {
  const [liste, setListe] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const stand = useSyncExternalStore(textAbgleich.abonniere, textAbgleich.stand);
  const aktivRef = useRef(true);
  const ladeNrRef = useRef(0);
  const sucheRef = useRef<HTMLInputElement>(null);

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

  function leereFilter() {
    setFilter("");
    sucheRef.current?.focus();
  }

  const zeigeFilter = liste !== null && liste.length >= FILTER_AB_ORDNERN;
  const nadel = zeigeFilter ? normalisiere(filter.trim()) : "";
  const sichtbar = liste ? (nadel ? liste.filter((o) => enthaelt(normalisiere(o), nadel)) : liste) : [];
  const zeigeBalken = stand.gesamt > 0 && (stand.laeuft || stand.fertig < stand.gesamt);
  const fertigGeklemmt = Math.max(0, Math.min(stand.fertig, stand.gesamt));
  const prozent = prozentWert(fertigGeklemmt, stand.gesamt);
  const neuEinlesen = Boolean(stand.fehler) || stand.fertig < stand.gesamt;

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
      {zeigeFilter && (
        <div className="pdf-ordner-filter">
          <div className="pdf-ordner-suche">
            <span className="pdf-ordner-suche-symbol" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </span>
            <input
              ref={sucheRef}
              type="search"
              aria-label="PDF-Ordner filtern"
              placeholder="Ordner filtern …"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                  if (e.key === "Escape") e.stopPropagation();
                  return;
                }
                if (e.key === "Escape" && filter) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopPropagation();
                  setFilter("");
                }
              }}
            />
            {filter && (
              <button
                type="button"
                className="pdf-ordner-suche-leeren"
                aria-label="Filter leeren"
                title="Filter leeren"
                onClick={leereFilter}
              >
                ×
              </button>
            )}
          </div>
          {nadel && sichtbar.length > 0 && (
            <span className="gedaempft klein pdf-ordner-suche-status" role="status" aria-live="polite">
              {sichtbar.length} von {liste.length}
            </span>
          )}
        </div>
      )}
      {liste && liste.length > 0 && nadel && sichtbar.length === 0 && (
        <div className="pdf-ordner-leer" role="status" aria-live="polite">
          <p className="gedaempft klein">Kein Ordner passt zu „{filter.trim()}“.</p>
          <button type="button" onClick={leereFilter}>
            Filter leeren
          </button>
        </div>
      )}
      {sichtbar.length > 0 && (
        <ul className="pdf-ordner-liste">
          {sichtbar.map((o) => (
            <li key={o}>
              <span className="mono pfad">{o}</span>
              <button type="button" aria-label={`${o} entfernen`} onClick={() => void machen(() => pdfOrdnerEntfernen(o))}>
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      {liste && (
        <div className="pdf-abgleich">
          <div className="pdf-abgleich-kopf">
            <span className={stand.fehler ? "fehler klein pdf-abgleich-text" : "gedaempft klein pdf-abgleich-text"}>
              {abgleichText(stand)}
            </span>
            {stand.laeuft ? (
              <button type="button" onClick={() => textAbgleich.stoppe()}>
                Anhalten
              </button>
            ) : (
              <button type="button" onClick={() => void textAbgleich.starte()}>
                {neuEinlesen ? "Neu einlesen" : "Jetzt prüfen"}
              </button>
            )}
          </div>
          {zeigeBalken && (
            <div className="pdf-abgleich-fortschritt">
              <div
                className="pdf-abgleich-balken"
                role="progressbar"
                aria-label="Fortschritt beim Lesen der PDF-Texte"
                aria-valuemin={0}
                aria-valuemax={stand.gesamt}
                aria-valuenow={fertigGeklemmt}
                aria-valuetext={`${fertigGeklemmt} von ${stand.gesamt} (${prozent} %)`}
              >
                <div className="pdf-abgleich-balken-fuellung" style={{ width: `${prozent}%` }} />
              </div>
              <span className="gedaempft klein pdf-abgleich-zahl">
                {fertigGeklemmt} / {stand.gesamt} ({prozent} %)
              </span>
            </div>
          )}
        </div>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </section>
  );
}
