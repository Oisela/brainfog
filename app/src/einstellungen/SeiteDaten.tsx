import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SyncEinstellungen } from "../sync/SyncEinstellungen";
import UpdateBereich from "../update/UpdateBereich";
import { UpdateKnopf } from "../update/UpdateHinweis";
import { useVault } from "../vault";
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
  return (
    <>
      <Meldungen zeilen={backupMeldungen(s, jetzt)} />
      <p className="klein gedaempft">
        Ordner: <span className="mono">{ohneVerbatim(s.ordner)}</span>
      </p>
    </>
  );
}

/** Sync state from data; also used by the tests. */
export function SyncAnzeige({ s }: { s: SyncStand }) {
  const m = syncMeldung(s);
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
  if (stand.art === "laedt") return <p className="gedaempft">Wird gelesen …</p>;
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
  const [stand, neu] = useLaden(backupStatus);
  const keinGit = stand.art === "da" && stand.wert.uncommitted === null;
  const kann = stand.art === "da" && !keinGit;
  const grund = keinGit
    ? "Der Vault ist noch kein Git-Repository. Backups brauchen eins."
    : stand.art === "laedt"
      ? "Backup-Status wird gelesen …"
      : stand.art === "fehler"
        ? stand.text
        : undefined;
  return (
    <section aria-labelledby="h-backup">
      <h2 id="h-backup">
        <Hilfe
          name="Backup"
          text="Beim Öffnen sichert die App den Vault einmal am Tag als Git-Bundle außerhalb des Vaults. Ältere Backups räumt sie selbst auf."
        >
          Backup
        </Hilfe>
      </h2>
      <Zustand stand={stand} kind={(s) => <BackupAnzeige s={s} jetzt={new Date()} />} />
      <Aktion
        titel="Jetzt sichern"
        laeuftTitel="Sichert …"
        disabled={!kann}
        title={grund}
        aus={async () => {
          const res = await backupJetzt();
          window.dispatchEvent(new Event("lern-backup"));
          return { text: backupNeuText(res), warnung: false };
        }}
        danach={neu}
      />
    </section>
  );
}

export function SyncAbschnitt() {
  const [stand, neu] = useLaden(syncStatus);
  const meldung = stand.art === "da" ? syncMeldung(stand.wert) : null;
  const kann = !!meldung?.kannSyncen;
  return (
    <section aria-labelledby="h-sync">
      <h2 id="h-sync">
        <Hilfe
          name="Sync"
          text="Abgleichen committet deine Änderungen, holt die vom anderen Gerät und lädt hoch. Bei einem Konflikt lädt sie nichts hoch."
        >
          Sync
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
        titel="Jetzt abgleichen"
        laeuftTitel="Gleicht ab …"
        disabled={!kann}
        title={meldung && !meldung.kannSyncen ? meldung.text : undefined}
        aus={async () => syncErgebnisText(await syncJetzt())}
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
      if (lebtRef.current) setFehler(fehlerText(e));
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
          name="Automatisch synchronisieren"
          text="Gleicht von selbst ab: beim Öffnen des Vaults, eine Minute nach einer Änderung, alle fünf Minuten und beim Schließen. Bei einem Konflikt hält er an, bis du ihn gelöst und von Hand abgeglichen hast. Gilt nur für dieses Gerät."
        >
          <span className="einstellung-name">Automatisch synchronisieren</span>
        </Hilfe>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
      <div className="einstellung-wert">
        <Schalter an={an.wert} disabled={laeuft} onWechsel={(w) => void wechsel(w)}>
          Automatisch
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
      if (lebtRef.current) setFehler(fehlerText(e));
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
          name="Feedback-Screenshots mitsyncen"
          text="Standardmäßig aus. Wenn aktiv, werden komprimierte Feedback-Screenshots (max. 400 KB pro Bild, höchstens 10 MB insgesamt) im eigenen privaten Vault-Repo mitgesynct. Rohbilder (*-roh.png) und größere Anhänge bleiben immer ausgeschlossen."
        >
          <span className="einstellung-name">Feedback-Screenshots mitsyncen</span>
        </Hilfe>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
      <div className="einstellung-wert">
        <Schalter an={an.wert} disabled={laeuft} onWechsel={(w) => void wechsel(w)}>
          Mitsyncen
        </Schalter>
      </div>
    </div>
  );
}

export function UpdateAbschnitt() {
  return (
    <section id="e-update" tabIndex={-1} aria-labelledby="h-update">
      <h2 id="h-update">
        <Hilfe
          name="Update"
          text="Nach Updates suchen und installieren, vorige Version der App oder einen früheren Stand des Vaults wiederherstellen."
        >
          Update
        </Hilfe>
      </h2>
      <UpdateKnopf />
      <UpdateBereich />
    </section>
  );
}

export function SeiteDaten() {
  const { vault, wechsle, fehler } = useVault();
  return (
    <>
      <section id="e-vault" aria-labelledby="h-vault">
        <h2 id="h-vault">Lern-Vault (alt)</h2>
        <p className="klein gedaempft">Bisheriger Speicherort für Lektionen, Karten und Fortschritt. Neue Inhalte liegen in den Cortex-Ordnern deiner Vaults (Einstellungen › Dateien &amp; Daten).</p>
        <Zeile name="Vault-Ordner" hilfe="Alles, was du lernst, liegt in diesem Ordner.">
          <button onClick={wechsle}>Anderen Vault öffnen</button>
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
