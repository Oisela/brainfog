import { useEffect, useRef, useState, type ReactNode } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { kopiereInZwischenablage } from "../zwischenablage";
import { linkOeffnen } from "./oeffnen";
import "./link.css";

/** How long the "Kopiert" confirmation stays on the copy button before resetting. */
export const KOPIERT_DAUER_MS = 2000;

export interface LinkVorschauProps {
  url: string;
  titel?: string;
  laedt?: boolean;
  fehler?: string | null;
  onErneutLaden?: () => void;
  onOeffnen?: (url: string) => Promise<void> | void;
  kopieren?: (text: string) => Promise<void>;
  children?: ReactNode;
}

/** Extracts a readable target domain from a URL, stripping a leading `www.` prefix. */
export function linkDomain(url: string): string {
  const bereinigt = url.trim();
  if (!bereinigt) return "Unbekannte Quelle";
  try {
    const host = new URL(bereinigt).hostname;
    return host ? host.replace(/^www\./i, "") : bereinigt;
  } catch {
    return bereinigt;
  }
}

/**
 * Compact preview shell for web links (0.9, #2827): header bar with target domain badge,
 * one-click URL copy with temporary "Kopiert" feedback, browser open action, and a clear
 * loading/empty/error state with an "Erneut laden" retry button.
 */
export function LinkVorschau({
  url,
  titel,
  laedt = false,
  fehler = null,
  onErneutLaden,
  onOeffnen = linkOeffnen,
  kopieren = kopiereInZwischenablage,
  children,
}: LinkVorschauProps) {
  const [kopiert, setKopiert] = useState(false);
  const [aktionsFehler, setAktionsFehler] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Incremented on url change and unmount so late promises/timers never touch stale state.
  const laufRef = useRef(0);

  const zielUrl = url.trim();
  const hatUrl = zielUrl.length > 0;

  useEffect(() => {
    laufRef.current += 1;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setKopiert(false);
    setAktionsFehler(null);
    return () => {
      laufRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [zielUrl]);

  const domain = linkDomain(zielUrl);
  const kopfTitel = titel?.trim() || domain;

  const kopiereUrl = async () => {
    if (!hatUrl) return;
    const lauf = laufRef.current;
    setAktionsFehler(null);
    try {
      await kopieren(zielUrl);
      if (laufRef.current !== lauf) return;
      setKopiert(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (laufRef.current === lauf) setKopiert(false);
      }, KOPIERT_DAUER_MS);
    } catch (e) {
      if (laufRef.current !== lauf) return;
      setKopiert(false);
      setAktionsFehler(`Link ließ sich nicht kopieren: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const oeffneUrl = async () => {
    if (!hatUrl) return;
    const lauf = laufRef.current;
    setAktionsFehler(null);
    try {
      await onOeffnen(zielUrl);
    } catch (e) {
      if (laufRef.current !== lauf) return;
      setAktionsFehler(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="karte link-vorschau" aria-label={`Link-Vorschau: ${kopfTitel}`}>
      <header className="link-vorschau-kopf">
        <div className="link-vorschau-meta">
          <div className="link-vorschau-titelzeile">
            <h3 className="link-vorschau-titel" aria-label={kopfTitel}>
              {kopfTitel}
            </h3>
            <span className="chip link-vorschau-domain" data-domain={domain} aria-label={`Ziel-Domain: ${domain}`}>
              <SymbolBild name="verbindung" groesse={14} />
              <span className="link-vorschau-domain-text">{domain}</span>
            </span>
          </div>
          {hatUrl && (
            <p className="link-vorschau-url mono" aria-label={`Adresse: ${zielUrl}`}>
              {zielUrl}
            </p>
          )}
        </div>

        <div className="link-vorschau-aktionen">
          <button
            type="button"
            className="mit-symbol link-vorschau-kopieren"
            data-kopiert={kopiert ? "1" : "0"}
            disabled={!hatUrl}
            onClick={() => void kopiereUrl()}
          >
            <SymbolBild name={kopiert ? "haken" : "kopieren"} groesse={16} />
            <span>{kopiert ? "Kopiert" : "Link kopieren"}</span>
          </button>
          <button
            type="button"
            className="mit-symbol"
            aria-label="Im Browser öffnen"
            disabled={!hatUrl}
            onClick={() => void oeffneUrl()}
          >
            <SymbolBild name="oeffnen" groesse={16} />
            <span>Öffnen</span>
          </button>
        </div>
      </header>

      <span className="unsichtbar" role="status" aria-live="polite">
        {kopiert ? "Link in die Zwischenablage kopiert." : ""}
      </span>

      {aktionsFehler && (
        <p role="alert" className="link-vorschau-meldung">
          {aktionsFehler}
        </p>
      )}

      <div className="link-vorschau-inhalt">
        {fehler ? (
          <div role="alert" className="link-vorschau-fehler">
            <span className="status status-fehler">Laden fehlgeschlagen</span>
            <p className="link-vorschau-fehlertext">{fehler}</p>
            {onErneutLaden && (
              <div className="link-vorschau-fehler-aktionen">
                <button type="button" className="mit-symbol" disabled={laedt} onClick={onErneutLaden}>
                  <SymbolBild name="wiederholen" groesse={16} />
                  <span>Erneut laden</span>
                </button>
              </div>
            )}
          </div>
        ) : laedt ? (
          <p className="link-vorschau-status gedaempft">Link-Vorschau lädt …</p>
        ) : children ? (
          children
        ) : (
          <p className="link-vorschau-status gedaempft">
            Keine Vorschau verfügbar. Du kannst die Seite direkt im Browser öffnen oder den Link kopieren.
          </p>
        )}
      </div>
    </section>
  );
}
