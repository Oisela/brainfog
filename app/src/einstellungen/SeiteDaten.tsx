import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SyncEinstellungen } from "../sync/SyncEinstellungen";
import UpdateBereich from "../update/UpdateBereich";
import { UpdateKnopf } from "../update/UpdateHinweis";
import { useVault } from "../vault";
import { uebersetze, useAppSprache } from "./appSprache";
import { EntwicklerEinstellung } from "./EntwicklerEinstellung";
import { Gefahrenzone } from "./Gefahrenzone";
import { InspektorEinstellung } from "./InspektorEinstellung";
import { Zeile } from "./Zeile";
import {
  autoSyncAn,
  autoSyncSetzen,
  backupJetzt,
  backupStatus,
  feedbackBilderSyncAn,
  feedbackBilderSyncSetzen,
  syncJetzt,
  syncStatus,
  type BackupStatus,
  type SyncStand,
} from "./befehle";
import {
  backupMeldungen,
  backupNeuText,
  fehlerText,
  ohneVerbatim,
  syncErgebnisText,
  syncMeldung,
  type Meldung,
} from "./meldungen";

export type Laden<T> = { art: "laedt" } | { art: "fehler"; text: string } | { art: "da"; wert: T };

export function useLaden<T>(lies: () => Promise<T>): [Laden<T>, () => void] {
  const [stand, setStand] = useState<Laden<T>>({ art: "laedt" });
  const [runde, setRunde] = useState(0);
  useEffect(() => {
    let aktiv = true;
    lies().then(
      (wert) => aktiv && setStand({ art: "da", wert }),
      (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }),
    );
    return () => {
      aktiv = false;
    };
  }, [lies, runde]);
  return [stand, useCallback(() => setRunde((n) => n + 1), [])];
}

function Meldungen({ zeilen }: { zeilen: readonly Meldung[] }) {
  return (
    <ul className="meldungen">
      {zeilen.map((m) => (
        <li key={m.text} className={m.warnung ? "status status-hilfe" : undefined}>
          {m.text}
        </li>
      ))}
    </ul>
  );
}

/** Backup state from data; also used by the tests. */
export function BackupAnzeige({ s, jetzt }: { s: BackupStatus; jetzt: Date }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <Meldungen zeilen={backupMeldungen(s, jetzt, sprache)} />
      <p className="klein gedaempft">
        {t("Ordner:", "Folder:")} <span className="mono">{ohneVerbatim(s.ordner)}</span>
      </p>
    </>
  );
}

/** Sync state from data; also used by the tests. */
export function SyncAnzeige({ s }: { s: SyncStand }) {
  const [sprache] = useAppSprache();
  const m = syncMeldung(s, sprache);
  return <Meldungen zeilen={[m]} />;
}

/** A button that runs one command and shows its result below; the state is read again afterwards. */
function Aktion({
  titel,
  laeuftTitel,
  disabled,
  title,
  aus,
  danach,
}: {
  titel: string;
  laeuftTitel: string;
  disabled?: boolean;
  title?: string;
  aus: () => Promise<Meldung>;
  danach: () => void;
}) {
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ text: string; fehler: boolean } | null>(null);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  async function los() {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setErgebnis(null);
    try {
      const m = await aus();
      if (lebtRef.current) setErgebnis({ text: m.text, fehler: m.warnung });
    } catch (e) {
      if (lebtRef.current) setErgebnis({ text: fehlerText(e), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setLaeuft(false);
        danach();
      }
    }
  }
  return (
    <div className="aktion">
      <button type="button" disabled={disabled || laeuft} title={title} onClick={() => void los()}>
        {laeuft ? laeuftTitel : titel}
      </button>
      <p
        className={ergebnis?.fehler ? "klein fehler" : "klein erfolg"}
        role={ergebnis?.fehler ? "alert" : "status"}
        aria-live="polite"
      >
        {ergebnis?.text ?? ""}
      </p>
    </div>
  );
}

export function Zustand<T>({ stand, kind }: { stand: Laden<T>; kind: (wert: T) => ReactNode }) {
  const [sprache] = useAppSprache();
  if (stand.art === "laedt") return <p className="gedaempft">{uebersetze(sprache, "Wird gelesen …", "Loading …")}</p>;
  if (stand.art === "fehler") {
    return (
      <p className="fehler" role="alert">
        {stand.text}
      </p>
    );
  }
  return <>{kind(stand.wert)}</>;
}

export function BackupAbschnitt() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, neu] = useLaden(backupStatus);
  const keinGit = stand.art === "da" && stand.wert.uncommitted === null;
  const kann = stand.art === "da" && !keinGit;
  const grund = keinGit
    ? t(
        "Der Vault ist noch kein Git-Repository. Backups brauchen eins.",
        "The vault is not a Git repository yet. Backups require one.",
      )
    : stand.art === "laedt"
      ? t("Backup-Status wird gelesen …", "Loading backup status …")
      : stand.art === "fehler"
        ? stand.text
        : undefined;
  return (
    <section aria-labelledby="h-backup">
      <h2 id="h-backup">
        <Hilfe
          name={t("Backup", "Backup")}
          text={t(
            "Beim Öffnen sichert die App den Vault einmal am Tag als Git-Bundle außerhalb des Vaults. Ältere Backups räumt sie selbst auf.",
            "On startup, the app backs up the vault once a day as a Git bundle outside the vault and cleans up older backups automatically.",
          )}
        >
          {t("Backup", "Backup")}
        </Hilfe>
      </h2>
      <Zustand stand={stand} kind={(s) => <BackupAnzeige s={s} jetzt={new Date()} />} />
      <Aktion
        titel={t("Jetzt sichern", "Back up now")}
        laeuftTitel={t("Sichert …", "Backing up …")}
        disabled={!kann}
        title={grund}
        aus={async () => {
          const res = await backupJetzt();
          window.dispatchEvent(new Event("lern-backup"));
          return { text: backupNeuText(res, sprache), warnung: false };
        }}
        danach={neu}
      />
    </section>
  );
}

export function SyncAbschnitt() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, neu] = useLaden(syncStatus);
  const meldung = stand.art === "da" ? syncMeldung(stand.wert, sprache) : null;
  const kann = !!meldung?.kannSyncen;
  return (
    <section aria-labelledby="h-sync">
      <h2 id="h-sync">
        <Hilfe
          name={t("Sync", "Sync")}
          text={t(
            "Abgleichen committet deine Änderungen, holt die vom anderen Gerät und lädt hoch. Bei einem Konflikt lädt sie nichts hoch.",
            "Syncing commits your changes, pulls changes from other devices, and pushes. If there is a conflict, nothing is pushed.",
          )}
        >
          {t("Sync", "Sync")}
        </Hilfe>
      </h2>
      <Zustand stand={stand} kind={(s) => <SyncAnzeige s={s} />} />
      {stand.art === "da" && stand.wert.git && stand.wert.remote && (
        <>
          <AutoSyncSchalter />
          <FeedbackBilderSyncSchalter />
        </>
      )}
      <Aktion
        titel={t("Jetzt abgleichen", "Sync now")}
        laeuftTitel={t("Gleicht ab …", "Syncing …")}
        disabled={!kann}
        title={meldung && !meldung.kannSyncen ? meldung.text : undefined}
        aus={async () => syncErgebnisText(await syncJetzt(), sprache)}
        danach={neu}
      />
    </section>
  );
}

/**
 * The switch of the automatic sync, for this device only (`.lern/sync.json`). Test instances and
 * the copy of the live mode stay off whatever it says; the sign in the sidebar tells why.
 */
function AutoSyncSchalter() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [an, neu] = useLaden(autoSyncAn);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  if (an.art === "laedt") return null;
  if (an.art === "fehler") {
    return (
      <p className="klein fehler" role="alert">
        {an.text}
      </p>
    );
  }
  async function wechsel(wert: boolean) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await autoSyncSetzen(wert);
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setLaeuft(false);
        neu();
      }
    }
  }
  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <Hilfe
          name={t("Automatisch synchronisieren", "Sync automatically")}
          text={t(
            "Gleicht von selbst ab: beim Öffnen des Vaults, eine Minute nach einer Änderung, alle fünf Minuten und beim Schließen. Bei einem Konflikt hält er an, bis du ihn gelöst und von Hand abgeglichen hast. Gilt nur für dieses Gerät.",
            "Syncs automatically when opening the vault, one minute after a change, every five minutes, and on close. Pauses on a conflict until you resolve it and sync manually. Applies to this device only.",
          )}
        >
          <span className="einstellung-name">{t("Automatisch synchronisieren", "Sync automatically")}</span>
        </Hilfe>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
      <div className="einstellung-wert">
        <Schalter an={an.wert} disabled={laeuft} onWechsel={(w) => void wechsel(w)}>
          {t("Automatisch", "Automatic")}
        </Schalter>
      </div>
    </div>
  );
}

/**
 * Opt-in switch (default off) to sync compressed feedback screenshots (up to 400 KB each, 10 MB
 * total) in the learner's own private vault repository. Raw originals (`*-roh.png`) stay excluded.
 */
function FeedbackBilderSyncSchalter() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [an, neu] = useLaden(feedbackBilderSyncAn);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  if (an.art === "laedt") return null;
  if (an.art === "fehler") {
    return (
      <p className="klein fehler" role="alert">
        {an.text}
      </p>
    );
  }
  async function wechsel(wert: boolean) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await feedbackBilderSyncSetzen(wert);
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setLaeuft(false);
        neu();
      }
    }
  }
  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <Hilfe
          name={t("Feedback-Screenshots mitsyncen", "Sync feedback screenshots")}
          text={t(
            "Standardmäßig aus. Wenn aktiv, werden komprimierte Feedback-Screenshots (max. 400 KB pro Bild, höchstens 10 MB insgesamt) im eigenen privaten Vault-Repo mitgesynct. Rohbilder (*-roh.png) und größere Anhänge bleiben immer ausgeschlossen.",
            "Off by default. When enabled, compressed feedback screenshots (up to 400 KB each, 10 MB total) are synced in your private vault repo. Raw originals (*-roh.png) and larger attachments are always excluded.",
          )}
        >
          <span className="einstellung-name">{t("Feedback-Screenshots mitsyncen", "Sync feedback screenshots")}</span>
        </Hilfe>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
      <div className="einstellung-wert">
        <Schalter an={an.wert} disabled={laeuft} onWechsel={(w) => void wechsel(w)}>
          {t("Mitsyncen", "Sync")}
        </Schalter>
      </div>
    </div>
  );
}

export function UpdateAbschnitt() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <section id="e-update" tabIndex={-1} aria-labelledby="h-update">
      <h2 id="h-update">
        <Hilfe
          name={t("Update", "Update")}
          text={t(
            "Nach Updates suchen und installieren, vorige Version der App oder einen früheren Stand des Vaults wiederherstellen.",
            "Check for and install updates, or restore a previous app version or an earlier vault state.",
          )}
        >
          {t("Update", "Update")}
        </Hilfe>
      </h2>
      <UpdateKnopf />
      <UpdateBereich />
    </section>
  );
}

export function SeiteDaten() {
  const { vault, wechsle, fehler } = useVault();
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <section id="e-vault" aria-labelledby="h-vault">
        <h2 id="h-vault">{t("Lern-Vault (alt)", "Study vault (legacy)")}</h2>
        <p className="klein gedaempft">
          {t(
            "Bisheriger Speicherort für Lektionen, Karten und Fortschritt. Neue Inhalte liegen in den Cortex-Ordnern deiner Vaults (Einstellungen › Dateien & Daten).",
            "Previous location for lessons, cards, and progress. New content lives in the Cortex folders of your vaults (Settings › Files & Data).",
          )}
        </p>
        <Zeile
          name={t("Vault-Ordner", "Vault folder")}
          hilfe={t("Alles, was du lernst, liegt in diesem Ordner.", "Everything you study is stored in this folder.")}
        >
          <button onClick={wechsle}>{t("Anderen Vault öffnen", "Open another vault")}</button>
        </Zeile>
        <p className="mono pfad">{ohneVerbatim(vault.root)}</p>
        {fehler && (
          <p className="fehler klein" role="alert">
            {fehler}
          </p>
        )}
      </section>
      <BackupAbschnitt />
      <SyncEinstellungen />
      <SyncAbschnitt />
      <UpdateAbschnitt />
      <InspektorEinstellung />
      <EntwicklerEinstellung />
      <Gefahrenzone />
    </>
  );
}
