import { useEffect, useRef, useState, type CSSProperties } from "react";
import { appLocale, leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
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

const AKTION_TEXT_DE: Record<SyncDateieintrag["aktion"], string> = {
  hoch: "Hochgeladen",
  runter: "Heruntergeladen",
  merge: "Zusammengeführt",
  geloescht: "Gelöscht",
};

const AKTION_TEXT_EN: Record<SyncDateieintrag["aktion"], string> = {
  hoch: "Uploaded",
  runter: "Downloaded",
  merge: "Merged",
  geloescht: "Deleted",
};

type SyncBadgeStatus = SyncV2Stand | "pausiert";

/** Formats a local ISO timestamp (`YYYY-MM-DDTHH:mm`) as a relative localized label plus exact tooltip. */
export function relativZeitAnzeige(
  iso: string | null,
  jetzt: Date,
  sprache: AppSprache = leseAppSprache(),
): { kurz: string; exakt: string | null } {
  const bereinigt = iso?.trim() ?? "";
  if (!bereinigt) return { kurz: uebersetze(sprache, "noch nie synchronisiert", "never synced"), exakt: null };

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
  const exakt =
    sprache === "en"
      ? new Intl.DateTimeFormat(
          appLocale("en"),
          h !== undefined
            ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
            : { year: "numeric", month: "short", day: "numeric" },
        ).format(zeit)
      : h !== undefined
        ? `${t}.${mo}.${j}, ${h}:${mi}`
        : `${t}.${mo}.${j}`;
  const diffMin = Math.floor((jetzt.getTime() - zeit.getTime()) / 60_000);

  if (diffMin < 1) return { kurz: uebersetze(sprache, "gerade eben", "just now"), exakt };
  if (diffMin < 60) return { kurz: uebersetze(sprache, `vor ${diffMin} Min.`, `${diffMin} min ago`), exakt };

  const diffStd = Math.floor(diffMin / 60);
  if (diffStd < 24) {
    return {
      kurz: uebersetze(sprache, `vor ${diffStd} Std.`, `${diffStd} ${diffStd === 1 ? "hr" : "hrs"} ago`),
      exakt,
    };
  }

  const diffTage = Math.floor(diffStd / 24);
  if (diffTage === 1) return { kurz: uebersetze(sprache, "vor 1 Tag", "1 day ago"), exakt };
  if (diffTage < 30) return { kurz: uebersetze(sprache, `vor ${diffTage} Tagen`, `${diffTage} days ago`), exakt };

  return { kurz: zeitpunktText(bereinigt, jetzt), exakt };
}

function statusAnzeige(
  stand: SyncV2Stand,
  pausiert: boolean,
  konfliktAnzahl: number,
  sprache: AppSprache,
): {
  label: string;
  klasse: string;
  statusKey: SyncBadgeStatus;
} {
  if (konfliktAnzahl > 0) {
    return {
      label: uebersetze(
        sprache,
        konfliktAnzahl === 1 ? "Konflikt in 1 Datei" : `Konflikt in ${konfliktAnzahl} Dateien`,
        `Conflict in ${konfliktAnzahl} ${pl("en", konfliktAnzahl, "", "", "file", "files")}`,
      ),
      klasse: "status status-hilfe",
      statusKey: "konflikt",
    };
  }
  if (pausiert) return { label: uebersetze(sprache, "Pausiert", "Paused"), klasse: "status status-offen", statusKey: "pausiert" };
  switch (stand) {
    case "synchron":
      return { label: uebersetze(sprache, "Synchron", "Synced"), klasse: "status status-geloest", statusKey: "synchron" };
    case "laeuft":
      return { label: uebersetze(sprache, "Synchronisiere …", "Syncing …"), klasse: "status status-laeuft", statusKey: "laeuft" };
    case "offline":
      return { label: "Offline", klasse: "status status-hilfe", statusKey: "offline" };
    case "konflikt":
      return { label: uebersetze(sprache, "Konflikt", "Conflict"), klasse: "status status-hilfe", statusKey: "konflikt" };
    case "fehler":
      return { label: uebersetze(sprache, "Sync-Fehler", "Sync error"), klasse: "status status-fehler", statusKey: "fehler" };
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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const aktionText = sprache === "en" ? AKTION_TEXT_EN : AKTION_TEXT_DE;
  const ref = useRef<HTMLDivElement>(null);
  const zeigeLaden = useNachVerzoegerung(stand === "laeuft", 200);
  const [jetzt, setJetzt] = useState(() => new Date());
  const status = statusAnzeige(stand, pausiert, konflikte.length, sprache);
  const zeitInfo = relativZeitAnzeige(zuletzt, jetzt, sprache);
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
      aria-label={tr("Sync-Status", "Sync status")}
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
              {tr(
                "Noch kein Sync eingerichtet. Verbinde S3/Cloudflare R2 oder WebDAV, um deinen Vault optional Ende-zu-Ende verschlüsselt abzugleichen.",
                "Sync is not set up yet. Connect S3/Cloudflare R2 or WebDAV to sync your vault with optional end-to-end encryption.",
              )}
            </p>
          )}
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
          <div className="sync-aktionen">
            <button type="button" className="primaer" onClick={onEinrichten}>
              {gitStatus ? tr("Sync v2 einrichten", "Set up Sync v2") : tr("Sync einrichten", "Set up sync")}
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
            {zeitInfo.exakt
              ? tr(`Zuletzt synchronisiert: ${zeitInfo.kurz}`, `Last synced: ${zeitInfo.kurz}`)
              : tr("Noch nie synchronisiert", "Never synced")}
          </p>

          {laeuft && zeigeLaden && (
            <div className="sync-fortschritt" data-testid="sync-fortschritt" aria-live="polite">
              <div className="sync-popover-kopf">
                <span className="klein">{tr("Synchronisiere …", "Syncing …")}</span>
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
              {tr(
                "Offline — keine Verbindung zum Sync-Ziel. Deine Änderungen bleiben lokal gespeichert und werden später synchronisiert.",
                "Offline — no connection to the sync target. Your changes stay saved locally and will sync later.",
              )}
            </p>
          )}

          {stand === "fehler" && fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}

          {konflikte.length > 0 && (
            <div className="stapel">
              <ul className="sync-dateiliste" aria-label={tr("Offene Konflikte", "Open conflicts")}>
                {konflikte.map((k) => (
                  <li key={k.pfad} className="sync-datei">
                    <span className="sync-datei-pfad mono">{k.pfad}</span>
                    <span className="sync-datei-aktion">{tr("Konflikt", "Conflict")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {letzteDateien.length > 0 && (
            <ul className="sync-dateiliste" aria-label={tr("Letzte abgeglichene Dateien", "Recently synced files")}>
              {letzteDateien.map((d) => (
                <li key={`${d.aktion}:${d.pfad}`} className="sync-datei">
                  <span className="sync-datei-pfad mono">{d.pfad}</span>
                  <span className="sync-datei-aktion">{aktionText[d.aktion]}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="sync-aktionen">
            {konflikte.length > 0 ? (
              <button type="button" className="primaer" onClick={onKonfliktLoesen}>
                {tr("Konflikt lösen", "Resolve conflict")}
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
                  ? tr("Synchronisiere …", "Syncing …")
                  : stand === "fehler" || stand === "offline"
                    ? tr("Erneut versuchen", "Try again")
                    : tr("Jetzt synchronisieren", "Sync now")}
              </button>
            )}
            <button type="button" onClick={onPauseToggle}>
              {pausiert ? tr("Fortsetzen", "Resume") : tr("Pause", "Pause")}
            </button>
            <button type="button" className="verweis" onClick={onEinrichten}>
              {tr("Einrichten", "Configure")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
