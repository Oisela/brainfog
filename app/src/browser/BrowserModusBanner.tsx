import { useCallback, useEffect, useId, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import {
  istErlaubteBridgeUrl,
  istTauriUmgebung,
  liesBridgeKonfig,
  pruefeBridgeVerbindung,
  speichereBridgeKonfig,
  type BridgeStatus,
} from "./bridge";
import "./browserModus.css";

export interface BrowserModusBannerProps {
  /** Overrides Tauri detection (useful in tests or preview harnesses). */
  erzwingeAnzeige?: boolean;
  /** Runs an initial health check on mount (default: true). */
  autoPruefen?: boolean;
  /** Optional callback whenever the connection status updates. */
  onStatusWechsel?: (status: BridgeStatus) => void;
}

type Zustand = "prueft" | "verbunden" | "getrennt";

export function BrowserModusBanner({
  erzwingeAnzeige = false,
  autoPruefen = true,
  onStatusWechsel,
}: BrowserModusBannerProps) {
  const sichtbar = erzwingeAnzeige || !istTauriUmgebung();
  const [sprache] = useAppSprache();
  const [offen, setzeOffen] = useState(false);
  const [zustand, setzeZustand] = useState<Zustand>("getrennt");
  const [version, setzeVersion] = useState<string | undefined>(undefined);
  const [fehler, setzeFehler] = useState<string | undefined>(undefined);
  const [urlEingabe, setzeUrlEingabe] = useState(() => liesBridgeKonfig().basisUrl);
  const [tokenEingabe, setzeTokenEingabe] = useState(() => liesBridgeKonfig().token);
  const [eingabeFehler, setzeEingabeFehler] = useState<string | undefined>(undefined);

  const popoverId = useId();
  const urlFeldId = useId();
  const tokenFeldId = useId();
  const schalterRef = useRef<HTMLButtonElement>(null);
  const aktivRef = useRef(true);
  const onStatusWechselRef = useRef(onStatusWechsel);
  onStatusWechselRef.current = onStatusWechsel;

  const pruefe = useCallback(async (basisUrl: string, token: string) => {
    setzeZustand("prueft");
    setzeFehler(undefined);
    const ergebnis = await pruefeBridgeVerbindung({ basisUrl, token });
    if (!aktivRef.current) return;
    if (ergebnis.verbunden) {
      setzeZustand("verbunden");
      setzeVersion(ergebnis.version);
      setzeFehler(undefined);
    } else {
      setzeZustand("getrennt");
      setzeVersion(undefined);
      setzeFehler(ergebnis.fehler);
    }
    onStatusWechselRef.current?.(ergebnis);
  }, []);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!sichtbar || !autoPruefen) return;
    const konfig = liesBridgeKonfig();
    if (!konfig.basisUrl) return;
    void pruefe(konfig.basisUrl, konfig.token);
  }, [sichtbar, autoPruefen, pruefe]);

  useEffect(() => {
    if (!offen) return;
    const beiTaste = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setzeOffen(false);
        schalterRef.current?.focus();
      }
    };
    window.addEventListener("keydown", beiTaste);
    return () => window.removeEventListener("keydown", beiTaste);
  }, [offen]);

  if (!sichtbar) return null;

  const statusKlasse =
    zustand === "verbunden"
      ? "status status-geloest browser-banner-status"
      : zustand === "prueft"
        ? "status status-laeuft browser-banner-status"
        : "status status-fehler browser-banner-status";

  const statusText =
    zustand === "verbunden"
      ? uebersetze(sprache, "Verbunden", "Connected")
      : zustand === "prueft"
        ? uebersetze(sprache, "Prüft…", "Checking…")
        : uebersetze(sprache, "Getrennt", "Disconnected");

  const testeVerbindung = async () => {
    const bereinigt = urlEingabe.trim();
    if (!istErlaubteBridgeUrl(bereinigt)) {
      setzeEingabeFehler(
        uebersetze(
          sprache,
          "Nur HTTPS, localhost oder Tailscale (*.ts.net / 100.64.0.0/10) erlaubt.",
          "Only HTTPS, localhost, or Tailscale (*.ts.net / 100.64.0.0/10) URLs are allowed.",
        ),
      );
      return;
    }
    setzeEingabeFehler(undefined);
    const gespeichert = speichereBridgeKonfig({ basisUrl: bereinigt, token: tokenEingabe });
    setzeUrlEingabe(gespeichert.basisUrl);
    await pruefe(gespeichert.basisUrl, gespeichert.token);
  };

  return (
    <div
      className="browser-banner"
      role="region"
      aria-label={uebersetze(sprache, "Browser-Modus und Bridge-Verbindung", "Browser mode and bridge connection")}
    >
      <div className="browser-banner-info">
        <span className={statusKlasse} data-testid="browser-bridge-status">
          {statusText}
        </span>
        {version && <span className="browser-banner-version">v{version}</span>}
        <span className="browser-banner-hinweis">
          {uebersetze(
            sprache,
            "Browser-Modus · Mikrofon & lokale Dateidialoge bleiben auf dem Desktop.",
            "Browser mode · Microphone & local file dialogs stay on the desktop.",
          )}
        </span>
      </div>

      <div className="browser-banner-aktionen">
        <button
          ref={schalterRef}
          type="button"
          className="browser-banner-knopf"
          aria-expanded={offen}
          aria-controls={popoverId}
          onClick={() => setzeOffen((b) => !b)}
        >
          {offen
            ? uebersetze(sprache, "Schließen", "Close")
            : uebersetze(sprache, "Bridge einrichten", "Configure bridge")}
        </button>

        {offen && (
          <div
            id={popoverId}
            className="menue browser-popover"
            role="dialog"
            aria-label={uebersetze(sprache, "Bridge-Einstellungen", "Bridge settings")}
          >
            <div className="browser-popover-feld">
              <label htmlFor={urlFeldId}>{uebersetze(sprache, "Bridge-URL", "Bridge URL")}</label>
              <input
                id={urlFeldId}
                type="url"
                value={urlEingabe}
                onChange={(e) => {
                  setzeUrlEingabe(e.target.value);
                  setzeEingabeFehler(undefined);
                }}
                placeholder="https://brainfog.tailnet.ts.net"
                autoComplete="url"
              />
            </div>

            <div className="browser-popover-feld">
              <label htmlFor={tokenFeldId}>{uebersetze(sprache, "Session-Token (optional)", "Session token (optional)")}</label>
              <input
                id={tokenFeldId}
                type="password"
                value={tokenEingabe}
                onChange={(e) => setzeTokenEingabe(e.target.value)}
                placeholder={uebersetze(sprache, "Nur für diese Sitzung gespeichert", "Stored for this session only")}
                autoComplete="off"
              />
            </div>

            <p className="browser-popover-hinweis">
              {uebersetze(
                sprache,
                "Das Token bleibt nur im Sitzungsspeicher. Mikrofon und lokale Dateidialoge sind nur auf dem Desktop verfügbar.",
                "The token stays in session storage only. Microphone and local file dialogs are desktop-only.",
              )}
            </p>

            {eingabeFehler && (
              <p className="browser-popover-fehler" role="alert">
                {eingabeFehler}
              </p>
            )}
            {!eingabeFehler && zustand === "getrennt" && fehler && (
              <p className="browser-popover-fehler" role="alert">
                {fehler}
              </p>
            )}
            {!eingabeFehler && zustand === "verbunden" && (
              <p className="browser-popover-ok" role="status">
                {uebersetze(sprache, "Verbindung hergestellt.", "Connection established.")}
              </p>
            )}

            <div className="browser-popover-fuss">
              <button
                type="button"
                className="primaer"
                disabled={zustand === "prueft"}
                onClick={() => void testeVerbindung()}
              >
                {zustand === "prueft"
                  ? uebersetze(sprache, "Prüft…", "Checking…")
                  : uebersetze(sprache, "Verbindung testen", "Test connection")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
