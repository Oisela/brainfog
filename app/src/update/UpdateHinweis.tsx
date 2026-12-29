import { useState, useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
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

/**
 * Installs the signed update in place and restarts. `false`: the feed offers nothing for this app.
 * `melde` gets the whole percent loaded, `null` while the size is unknown.
 */
async function installieren(melde: (prozent: number | null) => void): Promise<boolean> {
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
  let gesamt = 0;
  try {
    // 900s (15 min) timeout for downloading the bundle (~100 MB AppImage) on slow links.
    await update.downloadAndInstall(
      (e) => {
        if (e.event === "Finished") return;
        if (e.event === "Started") {
          geladen = 0;
          gesamt = e.data.contentLength ?? 0;
        } else {
          geladen += e.data.chunkLength;
        }
        melde(gesamt > 0 ? Math.min(100, Math.floor((geladen / gesamt) * 100)) : null);
      },
      { timeout: 900_000 },
    );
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

/** The version put away with „Später“; for this session only, so the next start reminds again. */
const SPAETER_KEY = "update-spaeter";

type UpdateLaufStand = {
  schritt: "sichern" | "laden" | null;
  prozent: number | null;
  fehler: string | null;
  ladeFehler: string | null;
  linkFehler: string | null;
};

const RUHEND: UpdateLaufStand = {
  schritt: null,
  prozent: null,
  fehler: null,
  ladeFehler: null,
  linkFehler: null,
};

// Module level: every mounted UpdateKnopf shares one lock and progress/error state.
let laufStand: UpdateLaufStand = RUHEND;
let laufAktiv = false;
const laufHoerer = new Set<() => void>();

function setzeLauf(teil: Partial<UpdateLaufStand>) {
  laufStand = { ...laufStand, ...teil };
  for (const h of laufHoerer) h();
}

function useUpdateLauf(): UpdateLaufStand {
  return useSyncExternalStore(
    (h) => {
      laufHoerer.add(h);
      return () => laufHoerer.delete(h);
    },
    () => laufStand,
  );
}

/** Test helper. */
export function resetUpdateLauf() {
  laufAktiv = false;
  laufStand = RUHEND;
  for (const h of laufHoerer) h();
}

/**
 * `beschriftung` replaces the text of the button while nothing runs (Bau › Neuerungen, which names
 * the versions itself). „Später“ shows and works only in the header (update.css): Einstellungen
 * and Bau always offer the update.
 */
export function UpdateKnopf({ beschriftung }: { beschriftung?: string } = {}) {
  const update = useUpdateCheck();
  const neustart = useNeustart();
  const aktuell = useAppVersion();
  const [spaeter, setSpaeter] = useState(() => sessionStorage.getItem(SPAETER_KEY));
  const { schritt, prozent, fehler, ladeFehler, linkFehler } = useUpdateLauf();
  if (!update) return null;

  const signaturFehler = ladeFehler !== null && istSignaturFehler(ladeFehler);
  const oeffnen = () => {
    setzeLauf({ linkFehler: null });
    linkOeffnen(update.url).catch((e: Error) => {
      if (laufHoerer.size > 0) setzeLauf({ linkFehler: e.message });
    });
  };
  const klick = async () => {
    if (laufAktiv || (laufStand.ladeFehler !== null && istSignaturFehler(laufStand.ladeFehler))) return;
    if (neustart !== null) {
      // Installed already: only the restart is missing.
      if (neustart === "haengt") void neuStarten();
      return;
    }
    if (laufStand.ladeFehler !== null) {
      oeffnen();
      return;
    }
    laufAktiv = true;
    try {
      if (laufStand.fehler === null) {
        setzeLauf({ schritt: "sichern" });
        try {
          await updateSichern(update.version);
        } catch (e) {
          if (laufHoerer.size > 0) setzeLauf({ fehler: String(e) });
          return;
        }
      }
      if (laufHoerer.size === 0) return;
      setzeLauf({ prozent: null, schritt: "laden" });
      try {
        if (!(await installieren((p) => setzeLauf({ prozent: p }))) && laufHoerer.size > 0) oeffnen();
      } catch (e) {
        if (laufHoerer.size > 0) setzeLauf({ ladeFehler: fehlerUebersetzen(e) });
      }
    } finally {
      laufAktiv = false;
      setzeLauf({ schritt: null });
    }
  };

  const titel =
    linkFehler !== null
      ? `Link ging nicht auf: ${linkFehler}`
      : neustart !== null
        ? "Die neue Version ist installiert; es fehlt nur der Neustart"
        : signaturFehler
          ? `Signaturprüfung fehlgeschlagen – kein unsignierter Download: ${ladeFehler}`
          : ladeFehler !== null
            ? `Update ließ sich nicht installieren: ${ladeFehler}`
            : fehler !== null
              ? `Sicherung unvollständig: ${fehler}`
              : "Sichert zuerst den Vault, dann lädt und installiert es das Update und startet die App neu";
  const vergleich = aktuell === null ? null : `v${aktuell} → v${update.version}`;
  // The second part falls away in a narrow header (update.css); the first alone says the state.
  const [kurz, rest = ""] =
    linkFehler !== null
      ? ["Link ging nicht auf", `: ${linkFehler}`]
      : neustart === "laeuft"
        ? ["Starte neu …"]
        : neustart === "haengt"
          ? ["Jetzt neu starten"]
          : schritt === "sichern"
            ? ["Sichere den Vault …"]
            : schritt === "laden"
              ? ["Lade …"]
              : signaturFehler
                ? ["Signatur ungültig", " – Update abgebrochen"]
                : ladeFehler !== null
                  ? ["Update ging nicht", " – Download-Seite öffnen"]
                  : fehler !== null
                    ? ["Sicherung unvollständig", ` – trotzdem zu v${update.version}`]
                    : beschriftung !== undefined
                      ? [beschriftung]
                      : ["Update", vergleich === null ? ` verfügbar: v${update.version}` : " installieren"];
  const ruht = schritt === null && neustart === null;
  // After a failure the reason needs the room in the header.
  const zeigeVergleich =
    vergleich !== null && beschriftung === undefined && neustart === null && fehler === null && ladeFehler === null;

  return (
    <span className="update-gruppe" data-spaeter={ruht && spaeter === update.version ? "" : undefined}>
      {zeigeVergleich && <span className="update-vergleich">{vergleich}</span>}
      <button
        type="button"
        className="update-hinweis"
        disabled={schritt !== null || neustart === "laeuft" || signaturFehler}
        aria-label={kurz + rest + (vergleich === null ? "" : ` (${vergleich})`)}
        title={titel}
        onClick={() => void klick()}
      >
        {kurz}
        {rest && <span className="update-rest">{rest}</span>}
      </button>
      {schritt === "laden" && (
        <>
          {/* Not design/Balken: it cannot say "size unknown". */}
          <span
            className="kritzel update-balken"
            role="progressbar"
            aria-label={`Download von v${update.version}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={prozent ?? undefined}
          >
            <i style={{ width: `${prozent ?? 100}%` }} />
          </span>
          {prozent !== null && <span className="update-prozent">{prozent} %</span>}
        </>
      )}
      {ruht && (
        <button
          type="button"
          className="update-spaeter"
          title="Blendet den Hinweis bis zum nächsten Start aus; das Update bleibt unter Einstellungen › Update"
          onClick={() => {
            sessionStorage.setItem(SPAETER_KEY, update.version);
            setSpaeter(update.version);
          }}
        >
          Später
        </button>
      )}
    </span>
  );
}
