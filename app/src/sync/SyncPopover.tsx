import { useEffect, useRef, useState, type CSSProperties } from "react";
import { zeitpunktText } from "../einstellungen/meldungen";
import type { Zeichen, ZeichenArt } from "../layout/syncZeichenText";
import type { DateikonfliktDto, SyncDateieintrag, SyncV2Stand } from "./befehle";
import "./sync.css";

/** Shows a loading hint only after `ms` (D12), so fast operations never flicker. */
export function useNachVerzoegerung(aktiv: boolean, ms = 200): boolean {
  const [sichtbar, setSichtbar] = useState(false);
  useEffect(() => {
    if (!aktiv) {
      setSichtbar(false);
      return;
    }
    const id = window.setTimeout(() => setSichtbar(true), ms);
    return () => window.clearTimeout(id);
  }, [aktiv, ms]);
  return sichtbar;
}

const AKTION_TEXT: Record<SyncDateieintrag["aktion"], string> = {
  hoch: "Hochgeladen",
  runter: "Heruntergeladen",
  merge: "Zusammengeführt",
  geloescht: "Gelöscht",
};

type SyncBadgeStatus = SyncV2Stand | "pausiert";

/** Formats a local ISO timestamp (`YYYY-MM-DDTHH:mm`) as a relative German label plus exact tooltip. */
export function relativZeitAnzeige(
  iso: string | null,
  jetzt: Date,
): { kurz: string; exakt: string | null } {
  const bereinigt = iso?.trim() ?? "";
  if (!bereinigt) return { kurz: "noch nie synchronisiert", exakt: null };

  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(bereinigt);
  if (!m) return { kurz: bereinigt, exakt: bereinigt };

  const [, j, mo, t, h, mi, sek] = m;
  const zeit = new Date(
    Number(j),
    Number(mo) - 1,
    Number(t),
    Number(h ?? 0),
    Number(mi ?? 0),
    Number(sek ?? 0),
  );
  const exakt = h !== undefined ? `${t}.${mo}.${j}, ${h}:${mi}` : `${t}.${mo}.${j}`;
  const diffMin = Math.floor((jetzt.getTime() - zeit.getTime()) / 60_000);

  if (diffMin < 1) return { kurz: "gerade eben", exakt };
  if (diffMin < 60) return { kurz: `vor ${diffMin} Min.`, exakt };

  const diffStd = Math.floor(diffMin / 60);
  if (diffStd < 24) return { kurz: `vor ${diffStd} Std.`, exakt };

  const diffTage = Math.floor(diffStd / 24);
  if (diffTage === 1) return { kurz: "vor 1 Tag", exakt };
  if (diffTage < 30) return { kurz: `vor ${diffTage} Tagen`, exakt };

  return { kurz: zeitpunktText(bereinigt, jetzt), exakt };
}

function statusAnzeige(stand: SyncV2Stand, pausiert: boolean, konfliktAnzahl: number): {
  label: string;
  klasse: string;
  statusKey: SyncBadgeStatus;
} {
  if (konfliktAnzahl > 0) {
    return {
      label: konfliktAnzahl === 1 ? "Konflikt in 1 Datei" : `Konflikt in ${konfliktAnzahl} Dateien`,
      klasse: "status status-hilfe",
      statusKey: "konflikt",
    };
  }
  if (pausiert) return { label: "Pausiert", klasse: "status status-offen", statusKey: "pausiert" };
  switch (stand) {
    case "synchron":
      return { label: "Synchron", klasse: "status status-geloest", statusKey: "synchron" };
    case "laeuft":
      return { label: "Synchronisiere …", klasse: "status status-laeuft", statusKey: "laeuft" };
    case "offline":
      return { label: "Offline", klasse: "status status-hilfe", statusKey: "offline" };
    case "konflikt":
      return { label: "Konflikt", klasse: "status status-hilfe", statusKey: "konflikt" };
    case "fehler":
      return { label: "Sync-Fehler", klasse: "status status-fehler", statusKey: "fehler" };
  }
}

const GIT_STATUS_KLASSE: Record<ZeichenArt, string> = {
  ruhig: "status status-offen",
  laeuft: "status status-laeuft",
  warnung: "status status-hilfe",
  fehler: "status status-fehler",
};

export interface SyncPopoverProps {
  eingerichtet: boolean;
  /** Active Git auto-sync sign shown while Sync v2 is not configured. */
  gitStatus?: Zeichen | null;
  style?: CSSProperties;
  stand: SyncV2Stand;
  pausiert: boolean;
  fortschritt: number | null;
  letzteDateien: SyncDateieintrag[];
  konflikte: DateikonfliktDto[];
  zuletzt: string | null;
  fehler: string | null;
  onJetztAbgleichen: () => void;
  onPauseToggle: () => void;
  onKonfliktLoesen: () => void;
  onEinrichten: () => void;
  onSchliessen: () => void;
}

export function SyncPopover({
  eingerichtet,
  gitStatus = null,
  style,
  stand,
  pausiert,
  fortschritt,
  letzteDateien,
  konflikte,
  zuletzt,
  fehler,
  onJetztAbgleichen,
  onPauseToggle,
  onKonfliktLoesen,
  onEinrichten,
  onSchliessen,
}: SyncPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const zeigeLaden = useNachVerzoegerung(stand === "laeuft", 200);
  const [jetzt, setJetzt] = useState(() => new Date());
  const status = statusAnzeige(stand, pausiert, konflikte.length);
  const zeitInfo = relativZeitAnzeige(zuletzt, jetzt);
  const laeuft = stand === "laeuft";

  useEffect(() => {
    setJetzt(new Date());
    if (!eingerichtet || !zuletzt) return;
    const id = window.setInterval(() => setJetzt(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, [eingerichtet, zuletzt]);

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onSchliessen();
      }
    };
    const klickAussen = (e: PointerEvent) => {
      const ziel = e.target as Node | null;
      if (ziel && ref.current && !ref.current.contains(ziel)) {
        // Ignore clicks on the anchor button itself so toggling works cleanly.
        if (ziel instanceof Element && ziel.closest('[data-testid="sync-zeichen"]')) return;
        onSchliessen();
      }
    };
    window.addEventListener("keydown", taste);
    document.addEventListener("pointerdown", klickAussen, true);
    return () => {
      window.removeEventListener("keydown", taste);
      document.removeEventListener("pointerdown", klickAussen, true);
    };
  }, [onSchliessen]);

  return (
    <div
      ref={ref}
      className="sync-popover"
      role="dialog"
      aria-label="Sync-Status"
      data-testid="sync-popover"
      style={style}
    >
      <div className="sync-popover-kopf">
        <span className="sync-popover-titel">Sync</span>
        {eingerichtet ? (
          konflikte.length > 0 ? (
            <button
              type="button"
              className={`sync-status-knopf ${status.klasse}`}
              data-testid="sync-status-badge"
              data-status={status.statusKey}
              onClick={onKonfliktLoesen}
            >
              {status.label}
            </button>
          ) : (
            <span
              className={status.klasse}
              data-testid="sync-status-badge"
              data-status={status.statusKey}
            >
              {status.label}
            </span>
          )
        ) : gitStatus ? (
          <span className={GIT_STATUS_KLASSE[gitStatus.art]}>Git-Sync</span>
        ) : null}
      </div>

      {!eingerichtet ? (
        <div className="stapel">
          {gitStatus ? (
            <>
              <p className="klein">{gitStatus.text}</p>
              <p className="klein gedaempft">{gitStatus.titel}</p>
            </>
          ) : (
            <p className="klein gedaempft">
              Noch kein Sync eingerichtet. Verbinde S3/Cloudflare R2 oder WebDAV, um deinen Vault
              optional Ende-zu-Ende verschlüsselt abzugleichen.
            </p>
          )}
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
          <div className="sync-aktionen">
            <button type="button" className="primaer" onClick={onEinrichten}>
              {gitStatus ? "Sync v2 einrichten" : "Sync einrichten"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p
            className="sync-zeit klein gedaempft"
            title={zeitInfo.exakt ?? undefined}
            data-testid="sync-zuletzt"
          >
            {zeitInfo.exakt ? `Zuletzt synchronisiert: ${zeitInfo.kurz}` : "Noch nie synchronisiert"}
          </p>

          {laeuft && zeigeLaden && (
            <div className="sync-fortschritt" data-testid="sync-fortschritt" aria-live="polite">
              <div className="sync-popover-kopf">
                <span className="klein">Synchronisiere …</span>
                {fortschritt !== null && (
                  <span className="klein gedaempft">{Math.round(fortschritt)} %</span>
                )}
              </div>
              <div className="sync-fortschritt-bahn" aria-hidden="true">
                <div
                  className="sync-fortschritt-fuellung"
                  style={{ width: `${Math.max(8, Math.min(100, fortschritt ?? 35))}%` }}
                />
              </div>
            </div>
          )}

          {stand === "offline" && (
            <p className="sync-hinweis" role="status" data-testid="sync-offline-hinweis">
              Offline — keine Verbindung zum Sync-Ziel. Deine Änderungen bleiben lokal gespeichert
              und werden später synchronisiert.
            </p>
          )}

          {stand === "fehler" && fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}

          {konflikte.length > 0 && (
            <div className="stapel">
              <ul className="sync-dateiliste" aria-label="Offene Konflikte">
                {konflikte.map((k) => (
                  <li key={k.pfad} className="sync-datei">
                    <span className="sync-datei-pfad mono">{k.pfad}</span>
                    <span className="sync-datei-aktion">Konflikt</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {letzteDateien.length > 0 && (
            <ul className="sync-dateiliste" aria-label="Letzte abgeglichene Dateien">
              {letzteDateien.map((d) => (
                <li key={`${d.aktion}:${d.pfad}`} className="sync-datei">
                  <span className="sync-datei-pfad mono">{d.pfad}</span>
                  <span className="sync-datei-aktion">{AKTION_TEXT[d.aktion]}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="sync-aktionen">
            {konflikte.length > 0 ? (
              <button type="button" className="primaer" onClick={onKonfliktLoesen}>
                Konflikt lösen
              </button>
            ) : (
              <button
                type="button"
                className="primaer"
                disabled={laeuft || pausiert}
                aria-busy={laeuft}
                onClick={onJetztAbgleichen}
              >
                {laeuft
                  ? "Synchronisiere …"
                  : stand === "fehler" || stand === "offline"
                    ? "Erneut versuchen"
                    : "Jetzt synchronisieren"}
              </button>
            )}
            <button type="button" onClick={onPauseToggle}>
              {pausiert ? "Fortsetzen" : "Pause"}
            </button>
            <button type="button" className="verweis" onClick={onEinrichten}>
              Einrichten
            </button>
          </div>
        </>
      )}
    </div>
  );
}
