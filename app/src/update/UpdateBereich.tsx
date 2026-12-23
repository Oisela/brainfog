import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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
  const bericht = useStartBericht();
  return (
    <div className="update-bereich" data-testid="update-bereich">
      <VorigeVersion bericht={bericht} />
      {mitStaenden ? (
        <VaultStaende />
      ) : onSeiteDaten ? (
        <div className="ub-teil">
          <h3>Vault-Stand wiederherstellen</h3>
          <p className="ub-leise">
            Frühere Stände und Backups deines Vaults kannst du unter Dateien &amp; Daten wiederherstellen.
          </p>
          <button type="button" onClick={onSeiteDaten}>
            Zu den Vault-Ständen unter Dateien &amp; Daten …
          </button>
        </div>
      ) : null}
    </div>
  );
}

function VorigeVersion({ bericht }: { bericht: StartBericht | null }) {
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
        <h3>Vorige Version</h3>
        <p className="ub-leise">
          Noch keine bekannt. Die App merkt sich ab dem ersten Start nach einem Update, welche Version davor lief.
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
        setLaeuft("Sichere den Vault …");
        try {
          await updateSichern(vorige.version);
        } catch (e) {
          if (lebtRef.current) setFehler(String(e));
          return;
        }
      }
      if (!lebtRef.current) return;
      setLaeuft(`Installiere v${vorige.version} …`);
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
      <h3>Vorige Version</h3>
      <p>
        Vor <span className="mono">v{bericht.version}</span> lief <span className="mono">v{vorige.version}</span>
        <span className="ub-leise"> (bis {datum(vorige.bis)})</span>.
      </p>
      {bericht.schema_sprung && (
        <p className="ub-leise">
          Das Datenformat hat sich geändert: Unten den Stand „vor Update“ einspielen, statt einfach zu installieren.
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
          Vorige Version wiederherstellen …
        </button>
      )}
      {!url && <p className="ub-leise">Für diese Version gibt es keinen Download-Link.</p>}
      {frage && (
        <div className="ub-frage" role="group" aria-label="Vorige Version wiederherstellen">
          <p>Das passiert:</p>
          <ol>
            <li>Dein Vault wird zuerst gesichert (Stand „vor Update“, mit Tag).</li>
            <li>
              Die App lädt <span className="mono">v{vorige.version}</span>, prüft die Signatur, installiert sie anstelle
              von <span className="mono">v{bericht.version}</span> und startet neu. Dein Vault und deine Einstellungen
              bleiben.
            </li>
            <li>Klappt das nicht (außer bei Signaturfehler), öffnet sich der Download im Browser.</li>
          </ol>
          {bericht.schema_sprung ? (
            <p className="ub-leise">
              Mit <span className="mono">v{bericht.version}</span> hat sich das Datenformat geändert. Spiel vor dem
              Zurückgehen unten den Stand „vor Update“ ein, statt einfach zu installieren: Die ältere Version kann neuere
              Daten sonst nicht lesen.
            </p>
          ) : (
            <p className="ub-leise">
              Hat <span className="mono">v{bericht.version}</span> deinen Vault verändert, spiel vorher unten den Stand
              „vor Update“ zurück: Die ältere Version kennt diese Funktion vielleicht noch nicht.
            </p>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              Sicherung unvollständig: {fehler}
            </p>
          )}
          <div className="ub-knoepfe">
            <button type="button" className="primaer" disabled={laeuft !== null} onClick={() => void los()}>
              {laeuft ??
                (fehler === null ? `Ja, zurück zu v${vorige.version}` : `Trotzdem zurück zu v${vorige.version}`)}
            </button>
            <button type="button" disabled={laeuft !== null} onClick={() => setFrage(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {fertig &&
        (fertig.signatur ? (
          <p className="fehler" role="alert">
            Signaturprüfung fehlgeschlagen ({fertig.text}). Kein Download im Browser geöffnet.
          </p>
        ) : (
          <p className="ub-leise" role="status">
            Installieren ging nicht ({fertig.text}). Der Download ist im Browser geöffnet; nach der Installation die App
            neu starten.
          </p>
        ))}
    </div>
  );
}

const ART: Record<Wiederherstellbar["art"], string> = {
  taeglich: "Tägliches Backup",
  vor_update: "Vor dem Update",
  vor_wiederherstellen: "Vor einer Wiederherstellung",
};

function artText(w: Wiederherstellbar): string {
  return w.art === "vor_update" && w.version ? `Vor dem Update auf v${w.version}` : ART[w.art];
}

const SICHTBAR = 3;

function VaultStaende() {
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
          ? "Wiederhergestellt: Es wurden nur noch nicht gesicherte Änderungen verworfen (sie liegen im neuen Backup „Vor einer Wiederherstellung“)."
          : "Wiederhergestellt. Der Stand davor liegt als Backup „Vor einer Wiederherstellung“ in der Liste.";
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
      <h3>Vault-Stand wiederherstellen</h3>
      <p className="ub-leise">
        Backups vor jedem Update und einmal am Tag. Wiederherstellen macht einen neuen Commit, die Geschichte bleibt.
      </p>
      {ladeFehler && (
        <p className="fehler" role="alert">
          Backups nicht lesbar: {ladeFehler}
        </p>
      )}
      {liste && liste.length === 0 && <p className="ub-leise">Noch keine Backups.</p>}
      {erfolg && (
        <div className="ub-erfolg" role="status">
          <p>{erfolg}</p>
          <button type="button" onClick={() => location.reload()}>
            Ansicht neu laden
          </button>
        </div>
      )}
      {sichtbar && sichtbar.length > 0 && (
        <ul className="ub-liste">
          {sichtbar.map((w) => (
            <li key={w.pfad}>
              <div className="ub-zeile">
                <div className="ub-zeile-info">
                  <strong>{w.zeit ? zeitpunkt(w.zeit) : datum(w.datum)}</strong>
                  <span className="ub-leise"> · {artText(w)} · {groesse(w.groesse)}</span>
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
                    Diesen Stand wiederherstellen …
                  </button>
                )}
              </div>
              {gewaehlt === w.pfad && (
                <div className="ub-frage" role="group" aria-label="Stand wiederherstellen">
                  <p>
                    Dein Vault bekommt den Stand vom <strong>{w.zeit ? zeitpunkt(w.zeit) : datum(w.datum)}</strong>.
                  </p>
                  <ul>
                    <li>
                      Vorher wird der jetzige Stand gesichert, auch was noch nicht synchronisiert ist. Du kannst also
                      zurück.
                    </li>
                    <li>
                      Deine Lernspuren (Sitzungen, Fortschritt, Reviews, Journal, Ausgaben) bleiben erhalten. Alles andere,
                      was du seitdem geändert hast, ist danach nur noch in diesem neuen Backup.
                    </li>
                    <li>Eine laufende Lektion endet. Der nächste Sync lädt den wiederhergestellten Stand hoch.</li>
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
                      {laeuft ? "Stelle wieder her …" : "Ja, diesen Stand wiederherstellen"}
                    </button>
                    <button type="button" disabled={laeuft} onClick={() => setGewaehlt(null)}>
                      Abbrechen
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
          {alle ? "Weniger zeigen" : `Alle ${liste.length} zeigen`}
        </button>
      )}
    </div>
  );
}

function datum(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric", year: "numeric" });
}

function zeitpunkt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("de-AT", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function groesse(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
