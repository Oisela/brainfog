import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { absturzGeplanterNeustart } from "../api";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { linkOeffnen } from "../link/oeffnen";
import {
  geseheneVersion,
  loescheVorUpdateVersion,
  merkeGeseheneVersion,
  merkeVorUpdateVersion,
} from "../neu/logik";
import { useAppVersion } from "./appVersion";
import NeustartHinweis from "./NeustartHinweis";
import { neuStarten, useNeustart } from "./neustart";
import RueckfallHinweis from "./RueckfallHinweis";
import StartHinweis from "./StartHinweis";
import { updateSichern } from "./sicherung";
import { useUpdateCheck } from "./useUpdateCheck";
import { parseVersion } from "./version";
import "./update.css";

export interface LadeFortschritt {
  geladen: number;
  gesamt: number | null;
}

/** Clamped integer percent (0–100), or `null` when total size is unknown. */
export function fortschrittProzent(f: LadeFortschritt | null): number | null {
  if (!f || f.gesamt === null || f.gesamt <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((f.geladen / f.gesamt) * 100)));
}

/** Compact byte size in German notation for indeterminate downloads. */
export function formatBytes(bytes: number): string {
  const b = Math.max(0, bytes);
  if (b === 0) return "0 KB";
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return `${(b / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

// Module level like neustart.ts: dismissing "Später" holds across remounts (e.g. leaving focus
// mode) for this version, while a newer release appears again.
let spaeterVersion: string | null = null;
const spaeterHoerer = new Set<() => void>();

function setzeSpaeter(version: string | null) {
  spaeterVersion = version;
  for (const h of spaeterHoerer) h();
}

function useSpaeterVersion(): string | null {
  return useSyncExternalStore(
    (h) => {
      spaeterHoerer.add(h);
      return () => spaeterHoerer.delete(h);
    },
    () => spaeterVersion,
  );
}

/** Test helper. */
export function resetSpaeter() {
  setzeSpaeter(null);
}

/**
 * The button sits in the header's status area (4. 12.); this
 * mounts only the start check. Nothing is downloaded or installed before the click. The click
 * first saves the vault (tag plus bundle, uncommitted changes included, S2), then loads the
 * signed update, installs it and restarts the app. If saving fails, the reason is shown and a
 * second click updates anyway: the update itself does not touch the vault, so a missing
 * snapshot must not lock the user on an old version. If the update cannot be installed in place
 * (no signed artifact for this build, an app started outside its installer), the download page
 * opens instead, as before.
 */
export default function UpdateHinweis() {
  // The start check after an update (S2) rides along here, since this is mounted for every view.
  return (
    <>
      <RueckfallHinweis />
      <StartHinweis />
      <NeustartHinweis />
    </>
  );
}

/** Installs the signed update in place and restarts. `false`: the feed offers nothing for this app. */
async function installieren(onProgress?: (f: LadeFortschritt) => void): Promise<boolean> {
  // 30s timeout is plenty for the small manifest check.
  const update = await check({ timeout: 30_000 });
  if (!update) return false;
  // Windows may terminate the app during downloadAndInstall before neuStarten() is reached.
  const bisher = await getVersion().catch(() => null);
  let markerGesetzt = false;
  if (bisher && parseVersion(bisher) !== null) {
    merkeVorUpdateVersion(bisher);
    if (geseheneVersion() === null) merkeGeseheneVersion(bisher);
    markerGesetzt = true;
  }
  arbeitsort.sofortSpeichern();
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  // Windows terminates the app during downloadAndInstall without firing RunEvent::Exit;
  // clear the crash run marker beforehand so updates never trigger a false crash banner.
  if (inTauri) await absturzGeplanterNeustart(true).catch(() => {});
  let geladen = 0;
  let gesamt: number | null = null;
  let letzterWert: string | null = null;
  const schluessel = (stand: LadeFortschritt) => {
    const prozent = fortschrittProzent(stand);
    return prozent !== null ? `${prozent}%` : formatBytes(stand.geladen);
  };
  const onEvent = (event: DownloadEvent) => {
    if (!onProgress) return;
    if (event.event === "Started") {
      geladen = 0;
      gesamt =
        typeof event.data.contentLength === "number" && event.data.contentLength > 0
          ? event.data.contentLength
          : null;
      const stand: LadeFortschritt = { geladen, gesamt };
      letzterWert = schluessel(stand);
      onProgress(stand);
    } else if (event.event === "Progress") {
      geladen += Math.max(0, event.data.chunkLength);
      const stand: LadeFortschritt = { geladen, gesamt };
      // Throttle determinate (1 %) and indeterminate (formatted KB/MB) updates to avoid flooding React renders.
      const wert = schluessel(stand);
      if (wert !== letzterWert) {
        letzterWert = wert;
        onProgress(stand);
      }
    } else if (event.event === "Finished") {
      if (gesamt !== null) geladen = gesamt;
      const stand: LadeFortschritt = { geladen, gesamt };
      letzterWert = schluessel(stand);
      onProgress(stand);
    }
  };
  try {
    // 900s (15 min) timeout for downloading the bundle (~100 MB AppImage) on slow links.
    await update.downloadAndInstall(onEvent, { timeout: 900_000 });
  } catch (e) {
    if (inTauri) await absturzGeplanterNeustart(false).catch(() => {});
    if (markerGesetzt) loescheVorUpdateVersion();
    throw e;
  }
  // Windows exits for the installer before this line; Linux and macOS restart here. This flushes
  // the active workspace again.
  await neuStarten();
  return true;
}

/** True when an updater error indicates a signature mismatch; never fall back to an unsigned download. */
export function istSignaturFehler(e: unknown): boolean {
  const lower = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return (
    lower.includes("signature") ||
    lower.includes("minisign") ||
    lower.includes("signatur") ||
    lower.includes("signed version") ||
    lower.includes("pubkey") ||
    lower.includes("public key") ||
    lower.includes("key id")
  );
}

/** Prepends a short German translation to an update error, analogous to the way back. */
export function fehlerUebersetzen(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  const lower = text.toLowerCase();
  let prefix = "Update fehlgeschlagen";
  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("zeitüberschreitung")) {
    prefix = "Zeitüberschreitung";
  } else if (istSignaturFehler(text)) {
    prefix = "Signatur passt nicht";
  } else if (lower.includes("connect") || lower.includes("network") || lower.includes("verbindung")) {
    prefix = "Keine Verbindung";
  } else if (lower.includes("not found") || lower.includes("nicht gefunden")) {
    prefix = "Release nicht gefunden";
  } else if (lower.includes("permission") || lower.includes("berechtigung") || lower.includes("denied")) {
    prefix = "Berechtigung verweigert";
  }
  if (text.startsWith(prefix)) return text;
  return `${prefix}: ${text}`;
}

/**
 * `beschriftung` replaces the idle label while nothing runs (Bau › Neuerungen).
 * `ausblendbar` shows the "Später" button and hides this instance when dismissed (header only).
 */
export function UpdateKnopf({ beschriftung, ausblendbar = false }: { beschriftung?: string; ausblendbar?: boolean } = {}) {
  const update = useUpdateCheck();
  const neustart = useNeustart();
  const aktuell = useAppVersion();
  const spaeter = useSpaeterVersion();
  const [schritt, setSchritt] = useState<"sichern" | "laden" | null>(null);
  const [fortschritt, setFortschritt] = useState<LadeFortschritt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [linkFehler, setLinkFehler] = useState<string | null>(null);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  if (!update) return null;
  if (ausblendbar && neustart === null && spaeter === update.version) return null;

  const zeigeVergleich = aktuell !== null && parseVersion(aktuell) !== null && aktuell !== update.version;
  const kannSpaeter = ausblendbar && schritt === null && neustart === null;
  const prozent = fortschrittProzent(fortschritt);
  const geladen = fortschritt?.geladen ?? 0;
  const fortschrittText =
    prozent !== null
      ? `${prozent} %`
      : geladen === 0
        ? "Startet …"
        : formatBytes(geladen);

  const signaturFehler = ladeFehler !== null && istSignaturFehler(ladeFehler);
  const oeffnen = () => {
    setLinkFehler(null);
    linkOeffnen(update.url).catch((e: Error) => {
      if (lebtRef.current) setLinkFehler(e.message);
    });
  };
  const klick = async () => {
    if (laeuftRef.current || signaturFehler) return;
    if (neustart !== null) {
      // Installed already: only the restart is missing.
      if (neustart === "haengt") void neuStarten();
      return;
    }
    if (ladeFehler !== null) {
      oeffnen();
      return;
    }
    laeuftRef.current = true;
    try {
      if (fehler === null) {
        setSchritt("sichern");
        try {
          await updateSichern(update.version);
        } catch (e) {
          if (lebtRef.current) setFehler(String(e));
          return;
        }
      }
      if (!lebtRef.current) return;
      setFortschritt(null);
      setSchritt("laden");
      try {
        const ok = await installieren((f) => {
          if (lebtRef.current) setFortschritt(f);
        });
        if (!ok && lebtRef.current) oeffnen();
      } catch (e) {
        if (lebtRef.current) setLadeFehler(fehlerUebersetzen(e));
      }
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setSchritt(null);
        setFortschritt(null);
      }
    }
  };

  const spaeterKlicken = () => {
    if (!kannSpaeter) return;
    setzeSpaeter(update.version);
  };

  const titel =
    neustart !== null
      ? "Die neue Version ist installiert; es fehlt nur der Neustart"
      : signaturFehler
        ? `Update abgebrochen – Signaturprüfung fehlgeschlagen (kein unsignierter Download): ${ladeFehler}`
        : ladeFehler !== null
          ? `Download-Seite öffnen – Update ließ sich nicht installieren: ${ladeFehler}`
          : fehler !== null
            ? `Trotzdem zu v${update.version} – Sicherung unvollständig: ${fehler}`
            : "Sichert zuerst den Vault, dann lädt und installiert es das Update und startet die App neu";
  const vollerText =
    linkFehler ??
    (neustart === "laeuft"
      ? "Starte neu …"
      : neustart === "haengt"
        ? "Jetzt neu starten"
        : schritt === "sichern"
          ? "Sichere den Vault …"
          : schritt === "laden"
            ? zeigeVergleich
              ? "Lade …"
              : `Lade v${update.version} …`
            : signaturFehler
              ? "Signatur ungültig – Update abgebrochen"
              : ladeFehler !== null
                ? "Update ging nicht – Download-Seite öffnen"
                : fehler !== null
                  ? `Sicherung unvollständig – trotzdem zu v${update.version}`
                  : (beschriftung ?? (zeigeVergleich ? "Update installieren" : `Update verfügbar: v${update.version}`)));
  const kopfText =
    linkFehler ??
    (neustart === "laeuft"
      ? "Starte neu …"
      : neustart === "haengt"
        ? "Jetzt neu starten"
        : schritt === "sichern"
          ? "Sichere …"
          : schritt === "laden"
            ? "Lade …"
            : signaturFehler
              ? "Signatur ungültig"
              : ladeFehler !== null
                ? "Fehler – Download"
                : fehler !== null
                  ? "Sicherung fehlt"
                  : (beschriftung ?? (zeigeVergleich ? "Update installieren" : `Update v${update.version}`)));
  const schmalText =
    linkFehler !== null
      ? "Link-Fehler"
      : neustart === "laeuft"
        ? "Neustart …"
        : neustart === "haengt"
          ? "Neustart"
          : schritt === "sichern"
            ? "Sichere …"
            : schritt === "laden"
              ? "Lade"
              : signaturFehler
                ? "Signatur!"
                : ladeFehler !== null
                  ? "Fehler"
                  : fehler !== null
                    ? "Backup?"
                    : (beschriftung ?? "Update");

  return (
    <span
      className="update-hinweis-gruppe"
      role="group"
      aria-label={zeigeVergleich ? `Update von v${aktuell} auf v${update.version}` : `Update auf v${update.version}`}
      data-testid="update-hinweis-gruppe"
      onKeyDown={(e) => {
        if (e.key === "Escape" && kannSpaeter) {
          e.stopPropagation();
          spaeterKlicken();
        }
      }}
    >
      {zeigeVergleich && (
        <span
          className="update-vergleich"
          data-testid="update-vergleich"
          aria-label={`Version ${aktuell} auf ${update.version}`}
        >
          <span aria-hidden="true">v{aktuell} → v{update.version}</span>
        </span>
      )}
      <button
        type="button"
        className="update-hinweis"
        disabled={schritt !== null || neustart === "laeuft" || signaturFehler}
        aria-label={ausblendbar ? vollerText : undefined}
        title={titel}
        onClick={() => void klick()}
      >
        {ausblendbar ? (
          <>
            <span className="update-text-lang" aria-hidden="true">{kopfText}</span>
            <span className="update-text-kurz" aria-hidden="true">{schmalText}</span>
          </>
        ) : (
          vollerText
        )}
      </button>
      {schritt === "laden" && (
        <span className="update-fortschritt" data-testid="update-fortschritt">
          <span
            className="update-balken"
            role="progressbar"
            aria-label={`Download von v${update.version}`}
            {...(prozent !== null ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": prozent } : {})}
            aria-valuetext={fortschrittText}
          >
            <i
              className={prozent === null ? "update-balken-fuellung unbestimmt" : "update-balken-fuellung"}
              style={prozent === null ? undefined : { width: `${prozent}%` }}
            />
          </span>
          <span className={prozent === null ? "update-fortschritt-zahl unbestimmt" : "update-fortschritt-zahl"}>{fortschrittText}</span>
        </span>
      )}
      {kannSpaeter && (
        <button
          type="button"
          className="update-spaeter"
          data-testid="update-spaeter"
          aria-label={`Update auf v${update.version} später anzeigen`}
          onClick={spaeterKlicken}
        >
          Später
        </button>
      )}
    </span>
  );
}
