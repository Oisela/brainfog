import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { pdfOrdnerEntfernen, pdfOrdnerListe } from "../api";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { textAbgleich } from "./abgleich";
import "./pdf-ordner.css";

const FILTER_AB_ORDNERN = 4;

function prozentWert(fertig: number, gesamt: number): number {
  if (gesamt <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((fertig / gesamt) * 100)));
}

function abgleichText(s: ReturnType<typeof textAbgleich.stand>, sprache: AppSprache): string {
  if (s.fehler) {
    return uebersetze(
      sprache,
      `Texte lassen sich gerade nicht lesen: ${s.fehler}`,
      `Could not read texts right now: ${s.fehler}`,
    );
  }
  if (s.laeuft) {
    return s.gesamt > 0
      ? uebersetze(sprache, "Liest Texte für die Suche", "Reading text for search")
      : uebersetze(sprache, "Sucht neue PDFs …", "Looking for new PDFs …");
  }
  if (s.fertig < s.gesamt) return uebersetze(sprache, "Abgleich angehalten.", "Sync paused.");
  return uebersetze(sprache, "Die Texte aller PDFs sind gelesen.", "Text from all PDFs has been indexed.");
}

/**
 * Settings › Dateien: reading the text of the PDFs for the tutor's `suche`. The vaults above are
 * the PDF folders now (`pdf::alle_ordner`); folders chosen before 0.5 are listed here and still
 * count until removed. Nothing of them goes into the vault.
 */
export function PdfOrdner() {
  const [sprache] = useAppSprache();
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
          name={uebersetze(sprache, "Texte der PDFs", "PDF texts")}
          text={uebersetze(
            sprache,
            "Die PDFs deiner Vaults bleiben, wo sie sind; die App liest nur ihren Text für die Suche des Tutors. Altprüfungen, die du zurückhältst, liest sie nicht. Unter Windows lädt Drive für Desktop dabei jede Datei herunter, bei einem ganzen Uni-Ordner viele Gigabyte; wähle dort die Ordner, die du brauchst, oder stell sie in Drive auf „Offline verfügbar“.",
            "The PDFs in your vaults stay where they are; the app only reads their text for tutor search. Past exams you keep sealed are never read. On Windows, Drive for Desktop downloads each file when read, which can be many gigabytes for a full university folder; choose only the folders you need or mark them as “Available offline” in Drive.",
          )}
        >
          {uebersetze(sprache, "Texte der PDFs", "PDF texts")}
        </Hilfe>
      </h2>
      {liste && liste.length > 0 && (
        <p className="gedaempft klein">
          {uebersetze(
            sprache,
            "Früher gewählte PDF-Ordner, sie zählen weiter mit:",
            "Previously selected PDF folders (still included):",
          )}
        </p>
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
              aria-label={uebersetze(sprache, "PDF-Ordner filtern", "Filter PDF folders")}
              placeholder={uebersetze(sprache, "Ordner filtern …", "Filter folders …")}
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
                aria-label={uebersetze(sprache, "Filter leeren", "Clear filter")}
                title={uebersetze(sprache, "Filter leeren", "Clear filter")}
                onClick={leereFilter}
              >
                ×
              </button>
            )}
          </div>
          {nadel && sichtbar.length > 0 && (
            <span className="gedaempft klein pdf-ordner-suche-status" role="status" aria-live="polite">
              {uebersetze(sprache, `${sichtbar.length} von ${liste.length}`, `${sichtbar.length} of ${liste.length}`)}
            </span>
          )}
        </div>
      )}
      {liste && liste.length > 0 && nadel && sichtbar.length === 0 && (
        <div className="pdf-ordner-leer" role="status" aria-live="polite">
          <p className="gedaempft klein">
            {uebersetze(
              sprache,
              `Kein Ordner passt zu „${filter.trim()}“.`,
              `No folder matches “${filter.trim()}”.`,
            )}
          </p>
          <button type="button" onClick={leereFilter}>
            {uebersetze(sprache, "Filter leeren", "Clear filter")}
          </button>
        </div>
      )}
      {sichtbar.length > 0 && (
        <ul className="pdf-ordner-liste">
          {sichtbar.map((o) => (
            <li key={o}>
              <span className="mono pfad">{o}</span>
              <button
                type="button"
                aria-label={uebersetze(sprache, `${o} entfernen`, `Remove ${o}`)}
                onClick={() => void machen(() => pdfOrdnerEntfernen(o))}
              >
                {uebersetze(sprache, "Entfernen", "Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {liste && (
        <div className="pdf-abgleich">
          <div className="pdf-abgleich-kopf">
            <span className={stand.fehler ? "fehler klein pdf-abgleich-text" : "gedaempft klein pdf-abgleich-text"}>
              {abgleichText(stand, sprache)}
            </span>
            {stand.laeuft ? (
              <button type="button" onClick={() => textAbgleich.stoppe()}>
                {uebersetze(sprache, "Anhalten", "Pause")}
              </button>
            ) : (
              <button type="button" onClick={() => void textAbgleich.starte()}>
                {neuEinlesen
                  ? uebersetze(sprache, "Neu einlesen", "Re-index")
                  : uebersetze(sprache, "Jetzt prüfen", "Check now")}
              </button>
            )}
          </div>
          {zeigeBalken && (
            <div className="pdf-abgleich-fortschritt">
              <div
                className="pdf-abgleich-balken"
                role="progressbar"
                aria-label={uebersetze(sprache, "Fortschritt beim Lesen der PDF-Texte", "PDF text indexing progress")}
                aria-valuemin={0}
                aria-valuemax={stand.gesamt}
                aria-valuenow={fertigGeklemmt}
                aria-valuetext={uebersetze(
                  sprache,
                  `${fertigGeklemmt} von ${stand.gesamt} (${prozent} %)`,
                  `${fertigGeklemmt} of ${stand.gesamt} (${prozent}%)`,
                )}
              >
                <div className="pdf-abgleich-balken-fuellung" style={{ width: `${prozent}%` }} />
              </div>
              <span className="gedaempft klein pdf-abgleich-zahl">
                {uebersetze(
                  sprache,
                  `${fertigGeklemmt} / ${stand.gesamt} (${prozent} %)`,
                  `${fertigGeklemmt} / ${stand.gesamt} (${prozent}%)`,
                )}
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
