import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appLocale, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { linkOeffnen } from "../link/oeffnen";
import { detectPlatform } from "./release";
import { neustartErwarten, useNeustart } from "./neustart";
import {
  backupWiederherstellen,
  backupsListe,
  istAelter,
  useStartBericht,
  vorigeUrl,
  type StartBericht,
  type Wiederherstellbar,
} from "./sicherheit";
import { updateSichern } from "./sicherung";
import { istSignaturFehler } from "./UpdateHinweis";
import { useReleases } from "./useUpdateCheck";
import "./UpdateBereich.css";

/**
 * The way back after an update (S2): reinstall the previous version, or put an earlier state
 * of the vault back. Standalone, so it can sit on the settings page "Über" and inside the hint
 * after a failed start check. Nothing happens without a second, explicit click.
 */
export default function UpdateBereich({
  mitStaenden = true,
  onSeiteDaten,
}: {
  mitStaenden?: boolean;
  onSeiteDaten?: () => void;
} = {}) {
  const [sprache] = useAppSprache();
  const bericht = useStartBericht();
  return (
    <div className="update-bereich" data-testid="update-bereich">
      <VorigeVersion bericht={bericht} sprache={sprache} />
      {mitStaenden ? (
        <VaultStaende sprache={sprache} />
      ) : onSeiteDaten ? (
        <div className="ub-teil">
          <h3>{uebersetze(sprache, "Vault-Stand wiederherstellen", "Restore vault snapshot")}</h3>
          <p className="ub-leise">
            {uebersetze(
              sprache,
              "Frühere Stände und Backups deines Vaults kannst du unter Dateien & Daten wiederherstellen.",
              "You can restore earlier snapshots and backups of your vault under Files & Data.",
            )}
          </p>
          <button type="button" onClick={onSeiteDaten}>
            {uebersetze(
              sprache,
              "Zu den Vault-Ständen unter Dateien & Daten …",
              "Go to vault snapshots under Files & Data …",
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function VorigeVersion({ bericht, sprache }: { bericht: StartBericht | null; sprache: AppSprache }) {
  const releases = useReleases();
  const neustart = useNeustart();
  const [frage, setFrage] = useState(false);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fertig, setFertig] = useState<{ text: string; signatur: boolean } | null>(null);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  const vorige = bericht?.vorige;
  if (!bericht || !vorige || !istAelter(vorige.version, bericht.version)) {
    return (
      <div className="ub-teil">
        <h3>{uebersetze(sprache, "Vorige Version", "Previous version")}</h3>
        <p className="ub-leise">
          {uebersetze(
            sprache,
            "Noch keine bekannt. Die App merkt sich ab dem ersten Start nach einem Update, welche Version davor lief.",
            "None recorded yet. The app remembers which version ran before from the first launch after an update.",
          )}
        </p>
      </div>
    );
  }
  const url = vorigeUrl(vorige.version, releases, detectPlatform(navigator.userAgent));
  const los = async () => {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    try {
      // Second click after a failed snapshot goes on without it: installing does not touch the vault.
      if (fehler === null) {
        setLaeuft(uebersetze(sprache, "Sichere den Vault …", "Backing up vault …"));
        try {
          await updateSichern(vorige.version);
        } catch (e) {
          if (lebtRef.current) setFehler(String(e));
          return;
        }
      }
      if (!lebtRef.current) return;
      setLaeuft(uebersetze(sprache, `Installiere v${vorige.version} …`, `Installing v${vorige.version} …`));
      try {
        // Signed like a normal update; on success the shell restarts the app right after this returns.
        await invoke("zurueck_zu", { version: vorige.version });
        neustartErwarten();
        if (lebtRef.current) setFrage(false);
      } catch (e) {
        if (!lebtRef.current) return;
        const text = String(e);
        const signatur = istSignaturFehler(e);
        setFertig({ text, signatur });
        // Never redirect to an unsigned browser download after a signature verification failure.
        if (!signatur && url) {
          linkOeffnen(url).catch((l: Error) => {
            if (lebtRef.current) setFertig({ text: `${text} ${l.message}`, signatur: false });
          });
        }
        setFrage(false);
      }
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(null);
    }
  };

  return (
    <div className="ub-teil">
      <h3>{uebersetze(sprache, "Vorige Version", "Previous version")}</h3>
      <p>
        {sprache === "en" ? (
          <>
            Before <span className="mono">v{bericht.version}</span>, <span className="mono">v{vorige.version}</span>{" "}
            was running<span className="ub-leise"> (until {datum(vorige.bis, sprache)})</span>.
          </>
        ) : (
          <>
            Vor <span className="mono">v{bericht.version}</span> lief <span className="mono">v{vorige.version}</span>
            <span className="ub-leise"> (bis {datum(vorige.bis, sprache)})</span>.
          </>
        )}
      </p>
      {bericht.schema_sprung && (
        <p className="ub-leise">
          {uebersetze(
            sprache,
            "Das Datenformat hat sich geändert: Unten den Stand „vor Update“ einspielen, statt einfach zu installieren.",
            "The data format changed: restore the “Before update” snapshot below instead of just reinstalling.",
          )}
        </p>
      )}
      {!frage && (
        <button
          type="button"
          onClick={() => {
            setFehler(null);
            setFrage(true);
          }}
          disabled={!url || neustart !== null}
        >
          {uebersetze(sprache, "Vorige Version wiederherstellen …", "Restore previous version …")}
        </button>
      )}
      {!url && (
        <p className="ub-leise">
          {uebersetze(
            sprache,
            "Für diese Version gibt es keinen Download-Link.",
            "No download link is available for this version.",
          )}
        </p>
      )}
      {frage && (
        <div
          className="ub-frage"
          role="group"
          aria-label={uebersetze(sprache, "Vorige Version wiederherstellen", "Restore previous version")}
        >
          <p>{uebersetze(sprache, "Das passiert:", "What will happen:")}</p>
          <ol>
            <li>
              {uebersetze(
                sprache,
                "Dein Vault wird zuerst gesichert (Stand „vor Update“, mit Tag).",
                "Your vault is backed up first (“Before update” snapshot, with tag).",
              )}
            </li>
            <li>
              {sprache === "en" ? (
                <>
                  The app downloads <span className="mono">v{vorige.version}</span>, verifies the signature, installs
                  it in place of <span className="mono">v{bericht.version}</span>, and restarts. Your vault and
                  settings stay intact.
                </>
              ) : (
                <>
                  Die App lädt <span className="mono">v{vorige.version}</span>, prüft die Signatur, installiert sie
                  anstelle von <span className="mono">v{bericht.version}</span> und startet neu. Dein Vault und deine
                  Einstellungen bleiben.
                </>
              )}
            </li>
            <li>
              {uebersetze(
                sprache,
                "Klappt das nicht (außer bei Signaturfehler), öffnet sich der Download im Browser.",
                "If that fails (except for a signature error), the download opens in your browser.",
              )}
            </li>
          </ol>
          {bericht.schema_sprung ? (
            <p className="ub-leise">
              {sprache === "en" ? (
                <>
                  The data format changed with <span className="mono">v{bericht.version}</span>. Restore the “Before
                  update” snapshot below before rolling back: the older version cannot read newer data otherwise.
                </>
              ) : (
                <>
                  Mit <span className="mono">v{bericht.version}</span> hat sich das Datenformat geändert. Spiel vor dem
                  Zurückgehen unten den Stand „vor Update“ ein, statt einfach zu installieren: Die ältere Version kann
                  neuere Daten sonst nicht lesen.
                </>
              )}
            </p>
          ) : (
            <p className="ub-leise">
              {sprache === "en" ? (
                <>
                  If <span className="mono">v{bericht.version}</span> modified your vault, restore the “Before update”
                  snapshot below first: the older version may not know that feature yet.
                </>
              ) : (
                <>
                  Hat <span className="mono">v{bericht.version}</span> deinen Vault verändert, spiel vorher unten den
                  Stand „vor Update“ zurück: Die ältere Version kennt diese Funktion vielleicht noch nicht.
                </>
              )}
            </p>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {uebersetze(sprache, `Sicherung unvollständig: ${fehler}`, `Backup incomplete: ${fehler}`)}
            </p>
          )}
          <div className="ub-knoepfe">
            <button type="button" className="primaer" disabled={laeuft !== null} onClick={() => void los()}>
              {laeuft ??
                (fehler === null
                  ? uebersetze(sprache, `Ja, zurück zu v${vorige.version}`, `Yes, roll back to v${vorige.version}`)
                  : uebersetze(
                      sprache,
                      `Trotzdem zurück zu v${vorige.version}`,
                      `Roll back to v${vorige.version} anyway`,
                    ))}
            </button>
            <button type="button" disabled={laeuft !== null} onClick={() => setFrage(false)}>
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      )}
      {fertig &&
        (fertig.signatur ? (
          <p className="fehler" role="alert">
            {uebersetze(
              sprache,
              `Signaturprüfung fehlgeschlagen (${fertig.text}). Kein Download im Browser geöffnet.`,
              `Signature check failed (${fertig.text}). No download opened in browser.`,
            )}
          </p>
        ) : (
          <p className="ub-leise" role="status">
            {uebersetze(
              sprache,
              `Installieren ging nicht (${fertig.text}). Der Download ist im Browser geöffnet; nach der Installation die App neu starten.`,
              `Installation failed (${fertig.text}). The download opened in your browser; restart the app after installing.`,
            )}
          </p>
        ))}
    </div>
  );
}

const ART: Record<Wiederherstellbar["art"], { de: string; en: string }> = {
  taeglich: { de: "Tägliches Backup", en: "Daily backup" },
  vor_update: { de: "Vor dem Update", en: "Before update" },
  vor_wiederherstellen: { de: "Vor einer Wiederherstellung", en: "Before restore" },
};

function artText(w: Wiederherstellbar, sprache: AppSprache): string {
  return w.art === "vor_update" && w.version
    ? uebersetze(sprache, `Vor dem Update auf v${w.version}`, `Before update to v${w.version}`)
    : ART[w.art][sprache];
}

const SICHTBAR = 3;

function VaultStaende({ sprache }: { sprache: AppSprache }) {
  const [liste, setListe] = useState<Wiederherstellbar[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [alle, setAlle] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  const ladeSeqRef = useRef(0);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  const laden = useCallback(() => {
    const seq = ++ladeSeqRef.current;
    backupsListe()
      .then((l) => {
        if (!lebtRef.current || seq !== ladeSeqRef.current) return;
        setListe(l);
        setLadeFehler(null);
      })
      .catch((e: unknown) => {
        if (!lebtRef.current || seq !== ladeSeqRef.current) return;
        setLadeFehler(String(e));
      });
  }, []);
  useEffect(laden, [laden]);
  useEffect(() => {
    window.addEventListener("lern-backup", laden);
    return () => window.removeEventListener("lern-backup", laden);
  }, [laden]);

  const wiederherstellen = async (w: Wiederherstellbar) => {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      const r = await backupWiederherstellen(w.pfad);
      if (!lebtRef.current) return;
      const text =
        r.commit === null
          ? uebersetze(
              sprache,
              "Wiederhergestellt: Es wurden nur noch nicht gesicherte Änderungen verworfen (sie liegen im neuen Backup „Vor einer Wiederherstellung“).",
              "Restored: only unsaved changes were discarded (they are kept in the new “Before restore” backup).",
            )
          : uebersetze(
              sprache,
              "Wiederhergestellt. Der Stand davor liegt als Backup „Vor einer Wiederherstellung“ in der Liste.",
              "Restored. The previous state is kept in the list as a “Before restore” backup.",
            );
      setErfolg(r.hinweis ? `${text} ${r.hinweis}` : text);
      setGewaehlt(null);
      laden();
    } catch (e) {
      if (lebtRef.current) setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  };

  const sichtbar = liste && !alle ? liste.slice(0, SICHTBAR) : liste;
  return (
    <div className="ub-teil">
      <h3>{uebersetze(sprache, "Vault-Stand wiederherstellen", "Restore vault snapshot")}</h3>
      <p className="ub-leise">
        {uebersetze(
          sprache,
          "Backups vor jedem Update und einmal am Tag. Wiederherstellen macht einen neuen Commit, die Geschichte bleibt.",
          "Backups before each update and once a day. Restoring creates a new commit, preserving history.",
        )}
      </p>
      {ladeFehler && (
        <p className="fehler" role="alert">
          {uebersetze(sprache, `Backups nicht lesbar: ${ladeFehler}`, `Could not read backups: ${ladeFehler}`)}
        </p>
      )}
      {liste && liste.length === 0 && (
        <p className="ub-leise">{uebersetze(sprache, "Noch keine Backups.", "No backups yet.")}</p>
      )}
      {erfolg && (
        <div className="ub-erfolg" role="status">
          <p>{erfolg}</p>
          <button type="button" onClick={() => location.reload()}>
            {uebersetze(sprache, "Ansicht neu laden", "Reload view")}
          </button>
        </div>
      )}
      {sichtbar && sichtbar.length > 0 && (
        <ul className="ub-liste">
          {sichtbar.map((w) => (
            <li key={w.pfad}>
              <div className="ub-zeile">
                <div className="ub-zeile-info">
                  <strong>{w.zeit ? zeitpunkt(w.zeit, sprache) : datum(w.datum, sprache)}</strong>
                  <span className="ub-leise">
                    {" "}
                    · {artText(w, sprache)} · {groesse(w.groesse)}
                  </span>
                </div>
                {gewaehlt !== w.pfad && (
                  <button
                    type="button"
                    disabled={laeuft}
                    onClick={() => {
                      setGewaehlt(w.pfad);
                      setFehler(null);
                      setErfolg(null);
                    }}
                  >
                    {uebersetze(sprache, "Diesen Stand wiederherstellen …", "Restore this snapshot …")}
                  </button>
                )}
              </div>
              {gewaehlt === w.pfad && (
                <div
                  className="ub-frage"
                  role="group"
                  aria-label={uebersetze(sprache, "Stand wiederherstellen", "Restore snapshot")}
                >
                  <p>
                    {sprache === "en" ? (
                      <>
                        Your vault will be restored to{" "}
                        <strong>{w.zeit ? zeitpunkt(w.zeit, sprache) : datum(w.datum, sprache)}</strong>.
                      </>
                    ) : (
                      <>
                        Dein Vault bekommt den Stand vom{" "}
                        <strong>{w.zeit ? zeitpunkt(w.zeit, sprache) : datum(w.datum, sprache)}</strong>.
                      </>
                    )}
                  </p>
                  <ul>
                    <li>
                      {uebersetze(
                        sprache,
                        "Vorher wird der jetzige Stand gesichert, auch was noch nicht synchronisiert ist. Du kannst also zurück.",
                        "Your current state is backed up first, including unsynced changes. So you can always go back.",
                      )}
                    </li>
                    <li>
                      {uebersetze(
                        sprache,
                        "Deine Lernspuren (Sitzungen, Fortschritt, Reviews, Journal, Ausgaben) bleiben erhalten. Alles andere, was du seitdem geändert hast, ist danach nur noch in diesem neuen Backup.",
                        "Your learning history (sessions, progress, reviews, journal, usage) is preserved. Everything else changed since then stays only in that new backup.",
                      )}
                    </li>
                    <li>
                      {uebersetze(
                        sprache,
                        "Eine laufende Lektion endet. Der nächste Sync lädt den wiederhergestellten Stand hoch.",
                        "An active lesson will end. The next sync uploads the restored state.",
                      )}
                    </li>
                  </ul>
                  {fehler && (
                    <p className="fehler" role="alert">
                      {fehler}
                    </p>
                  )}
                  <div className="ub-knoepfe">
                    <button
                      type="button"
                      className="primaer"
                      disabled={laeuft}
                      onClick={() => void wiederherstellen(w)}
                    >
                      {laeuft
                        ? uebersetze(sprache, "Stelle wieder her …", "Restoring …")
                        : uebersetze(sprache, "Ja, diesen Stand wiederherstellen", "Yes, restore this snapshot")}
                    </button>
                    <button type="button" disabled={laeuft} onClick={() => setGewaehlt(null)}>
                      {uebersetze(sprache, "Abbrechen", "Cancel")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {liste && liste.length > SICHTBAR && (
        <button type="button" className="ub-link" onClick={() => setAlle((a) => !a)}>
          {alle
            ? uebersetze(sprache, "Weniger zeigen", "Show less")
            : uebersetze(sprache, `Alle ${liste.length} zeigen`, `Show all ${liste.length}`)}
        </button>
      )}
    </div>
  );
}

function datum(iso: string, sprache: AppSprache): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(appLocale(sprache), { day: "numeric", month: "numeric", year: "numeric" });
}

function zeitpunkt(iso: string, sprache: AppSprache): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(appLocale(sprache), {
        day: "numeric",
        month: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function groesse(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
