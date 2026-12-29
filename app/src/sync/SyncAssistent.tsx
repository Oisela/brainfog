import { useState } from "react";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import {
  standardKonfig,
  syncFehlerText,
  syncV2KonfigSpeichern,
  syncV2SchluesselErstellen,
  syncV2VerbindungTesten,
  type SyncV2Konfig,
  type SyncV2KonfigAntwort,
  type SyncV2Ziel,
} from "./befehle";
import { syncV2Store } from "./store";
import { useNachVerzoegerung } from "./SyncPopover";
import "./sync.css";

const SCHRITTE = ["Ziel", "Verbindung", "Verschlüsselung", "Testen"] as const;

export interface SyncAssistentProps {
  initial?: SyncV2KonfigAntwort | null;
  portal?: boolean;
  onGespeichert: (antwort: SyncV2KonfigAntwort) => void;
  onSchliessen: () => void;
}

export function SyncAssistent({
  initial,
  portal = false,
  onGespeichert,
  onSchliessen,
}: SyncAssistentProps) {
  const [gespeicherteBasis, setGespeicherteBasis] = useState<SyncV2KonfigAntwort | null>(
    initial ?? null,
  );
  const start = gespeicherteBasis?.konfig ?? standardKonfig();
  const [schritt, setSchritt] = useState(0);
  const [ziel, setZiel] = useState<SyncV2Ziel>(start.ziel === "aus" ? "s3" : start.ziel);
  const [endpoint, setEndpoint] = useState(start.endpoint);
  const [bucket, setBucket] = useState(start.bucket);
  const [region, setRegion] = useState(start.region || "auto");
  const [prefix, setPrefix] = useState(start.prefix);
  const [zugang, setZugang] = useState(start.zugang);
  const [webdavBearer, setWebdavBearer] = useState(start.webdav_bearer);
  const [geheimnis, setGeheimnis] = useState("");
  const [taktS, setTaktS] = useState(String(start.takt_s || 30));
  const [e2eAktiv, setE2eAktiv] = useState(start.e2e_aktiv);
  const [e2eEingabe, setE2eEingabe] = useState("");
  const [erzeugterSchluessel, setErzeugterSchluessel] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState(false);

  const [laeuft, setLaeuft] = useState(false);
  const zeigeLaden = useNachVerzoegerung(laeuft, 200);
  const [fehler, setFehler] = useState<string | null>(null);
  const [testErfolg, setTestErfolg] = useState(false);
  const hatGespeichertesGeheimnis = gespeicherteBasis?.hat_geheimnis ?? false;
  const [schluesselErzeugt, setSchluesselErzeugt] = useState(false);
  const hatGespeichertenSchluessel =
    schluesselErzeugt || (gespeicherteBasis?.hat_e2e_schluessel ?? false);
  // Switching backend or WebDAV auth mode must not silently reuse the old credential from the keychain.
  const geheimnisGesperrt =
    ziel !== (gespeicherteBasis?.konfig.ziel ?? "aus") ||
    (ziel === "webdav" && webdavBearer !== (gespeicherteBasis?.konfig.webdav_bearer ?? false));
  const kannAltesGeheimnisBehalten = hatGespeichertesGeheimnis && !geheimnisGesperrt;

  function baueKonfig(): SyncV2Konfig {
    const parsedTakt = Number.parseInt(taktS, 10);
    return {
      ziel,
      endpoint: endpoint.trim(),
      bucket: ziel === "s3" ? bucket.trim() : "",
      region: ziel === "s3" ? region.trim() || "auto" : "auto",
      prefix: ziel === "s3" ? prefix.trim() : "",
      zugang: ziel === "webdav" && webdavBearer ? "" : zugang.trim(),
      webdav_bearer: ziel === "webdav" ? webdavBearer : false,
      selektiv: start.selektiv,
      e2e_aktiv: e2eAktiv,
      takt_s: Number.isFinite(parsedTakt) && parsedTakt >= 5 ? parsedTakt : 30,
    };
  }

  function validiereSchritt(aktuell: number): string | null {
    if (aktuell === 1) {
      if (!endpoint.trim()) {
        return ziel === "s3"
          ? "Bitte gib einen S3/R2-Endpoint an."
          : "Bitte gib eine WebDAV-Adresse an.";
      }
      if (ziel === "s3") {
        if (!bucket.trim()) return "Bitte gib einen S3/R2-Bucket an.";
        if (!zugang.trim()) return "Bitte gib eine Access-Key-ID an.";
      } else if (!webdavBearer && !zugang.trim()) {
        return "Bitte gib einen WebDAV-Benutzernamen an.";
      }
      if (!geheimnis.trim() && !kannAltesGeheimnisBehalten) {
        return ziel === "s3"
          ? "Bitte gib deinen Secret Access Key ein."
          : webdavBearer
            ? "Bitte gib dein Bearer-Token ein."
            : "Bitte gib dein WebDAV-Passwort ein.";
      }
      const parsedTakt = Number.parseInt(taktS, 10);
      if (!Number.isFinite(parsedTakt) || parsedTakt < 5) {
        return "Der Sync-Takt muss mindestens 5 Sekunden betragen.";
      }
    }
    if (
      aktuell === 2 &&
      e2eAktiv &&
      !erzeugterSchluessel &&
      !e2eEingabe.trim() &&
      !hatGespeichertenSchluessel
    ) {
      return "Bitte erzeuge einen E2E-Schlüssel, gib einen vorhandenen Wiederherstellungs-Schlüssel ein oder schalte E2E aus.";
    }
    return null;
  }

  function weiter() {
    const problem = validiereSchritt(schritt);
    if (problem) {
      setFehler(problem);
      return;
    }
    setFehler(null);
    setSchritt((s) => Math.min(SCHRITTE.length - 1, s + 1));
  }

  async function schluesselErzeugen() {
    setLaeuft(true);
    setFehler(null);
    try {
      const neu = await syncV2SchluesselErstellen();
      setErzeugterSchluessel(neu);
      setE2eEingabe("");
      setKopiert(false);
      setSchluesselErzeugt(true);
      const aktuell = syncV2Store.zustand().konfigAntwort;
      if (aktuell) {
        syncV2Store.setzeKonfigAntwort({ ...aktuell, hat_e2e_schluessel: true });
      }
      void syncV2Store.konfigLaden();
    } catch (e) {
      setFehler(syncFehlerText(e));
      // Refresh keychain status: creating fails if a key already exists (e.g. after disconnect + restart).
      const aktuell = await syncV2Store.konfigLaden();
      if (aktuell) setGespeicherteBasis(aktuell);
    } finally {
      setLaeuft(false);
    }
  }

  async function schluesselKopieren() {
    if (!erzeugterSchluessel) return;
    try {
      await navigator.clipboard.writeText(erzeugterSchluessel);
      setKopiert(true);
    } catch {
      setFehler("Kopieren nicht möglich. Bitte markiere den Schlüssel von Hand.");
    }
  }

  async function speichernUndOptionalTesten(testen: boolean) {
    const problem = validiereSchritt(1) ?? validiereSchritt(2);
    if (problem) {
      setFehler(problem);
      return;
    }
    setLaeuft(true);
    setFehler(null);
    setTestErfolg(false);
    const vorher = gespeicherteBasis;
    const neuesGeheimnis = geheimnis.trim() || undefined;
    const neuerE2e = e2eEingabe.trim() || undefined;
    let gespeichert: SyncV2KonfigAntwort | null = null;
    try {
      gespeichert = await syncV2KonfigSpeichern({
        konfig: baueKonfig(),
        geheimnis: neuesGeheimnis,
        e2e_schluessel: neuerE2e,
      });
      if (testen) {
        await syncV2VerbindungTesten();
        setGespeicherteBasis(gespeichert);
        onGespeichert(gespeichert);
        setTestErfolg(true);
      } else {
        setGespeicherteBasis(gespeichert);
        onGespeichert(gespeichert);
        onSchliessen();
      }
    } catch (e) {
      const meldung = syncFehlerText(e);
      if (testen && gespeichert) {
        const altesGeheimnisUeberschrieben =
          (vorher?.hat_geheimnis ?? false) && Boolean(neuesGeheimnis);
        const alterE2eUeberschrieben = hatGespeichertenSchluessel && Boolean(neuerE2e);
        try {
          // Never delete the E2E key on rollback: after disconnect + restart `hat_e2e_schluessel`
          // is unknown (`false`), and a valid recovery key must never be destroyed on a test error.
          const zurueck = await syncV2KonfigSpeichern({
            konfig: vorher?.konfig ?? standardKonfig(),
            geheimnis_loeschen: !(vorher?.hat_geheimnis ?? false) && Boolean(neuesGeheimnis),
          });
          setGespeicherteBasis(zurueck);
          syncV2Store.setzeKonfigAntwort(zurueck);
          const hinweis =
            altesGeheimnisUeberschrieben && alterE2eUeberschrieben
              ? " (Konfiguration zurückgesetzt; das vorherige Geheimnis und der E2E-Schlüssel im Schlüsselbund wurden bereits überschrieben und müssen ggf. neu eingegeben werden.)"
              : altesGeheimnisUeberschrieben
                ? " (Konfiguration zurückgesetzt; das vorherige Geheimnis im Schlüsselbund wurde bereits überschrieben und muss neu eingegeben werden.)"
                : alterE2eUeberschrieben
                  ? " (Konfiguration zurückgesetzt; der vorherige E2E-Schlüssel im Schlüsselbund wurde bereits überschrieben und muss ggf. neu eingegeben werden.)"
                  : "";
          setFehler(`${meldung}${hinweis}`);
        } catch {
          // Rollback failed: keep UI and store consistent with what stayed on disk.
          setGespeicherteBasis(gespeichert);
          onGespeichert(gespeichert);
          setFehler(`${meldung} (Zurücksetzen fehlgeschlagen — Konfiguration bleibt gespeichert.)`);
        }
      } else {
        setFehler(meldung);
      }
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Dialog
      className="sync-dialog"
      aria-labelledby="sync-assistent-titel"
      portal={portal}
      onSchliessen={onSchliessen}
    >
      <div className="sync-dialog-kopf">
        <h2 id="sync-assistent-titel">Sync einrichten</h2>
        <button type="button" onClick={onSchliessen}>
          Schließen
        </button>
      </div>

      <ol className="sync-schritte liste-schlicht" aria-label="Einrichtungsschritte">
        {SCHRITTE.map((name, idx) => (
          <li
            key={name}
            className={idx === schritt ? "sync-schritt-aktiv" : undefined}
            aria-current={idx === schritt ? "step" : undefined}
          >
            {idx + 1}. {name}
          </li>
        ))}
      </ol>

      {schritt === 0 && (
        <div className="stapel">
          <p className="klein gedaempft">
            Wähle, wo dein verschlüsselter Vault-Spiegel gespeichert wird.
          </p>
          <div className="sync-ziel-liste">
            <button
              type="button"
              className="sync-ziel-knopf"
              aria-pressed={ziel === "s3"}
              onClick={() => setZiel("s3")}
            >
              <strong>S3 / Cloudflare R2</strong>
              <span className="klein gedaempft">
                Objektspeicher wie Cloudflare R2, Backblaze B2 oder AWS S3.
              </span>
            </button>
            <button
              type="button"
              className="sync-ziel-knopf"
              aria-pressed={ziel === "webdav"}
              onClick={() => setZiel("webdav")}
            >
              <strong>WebDAV</strong>
              <span className="klein gedaempft">
                Eigener Server, Nextcloud, OwnCloud oder NAS mit WebDAV-Zugang.
              </span>
            </button>
          </div>
          <p className="sync-hinweis">
            Zugangsdaten und der optionale E2E-Schlüssel landen ausschließlich im
            System-Schlüsselbund deines Geräts und niemals im Klartext in der Konfiguration.
          </p>
        </div>
      )}

      {schritt === 1 && (
        <div className="stapel">
          <div className="sync-feld">
            <label htmlFor="sync-endpoint">
              {ziel === "s3" ? "Endpoint-URL" : "WebDAV-Basis-URL"}
            </label>
            <input
              id="sync-endpoint"
              type="url"
              value={endpoint}
              placeholder={
                ziel === "s3"
                  ? "https://account.r2.cloudflarestorage.com"
                  : "https://cloud.beispiel.de/remote.php/dav/files/name/brainfog"
              }
              onChange={(e) => setEndpoint(e.target.value)}
            />
          </div>

          {ziel === "s3" ? (
            <div className="sync-raster">
              <div className="sync-feld">
                <label htmlFor="sync-bucket">Bucket</label>
                <input
                  id="sync-bucket"
                  type="text"
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                />
              </div>
              <div className="sync-feld">
                <label htmlFor="sync-region">Region</label>
                <input
                  id="sync-region"
                  type="text"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                />
              </div>
              <div className="sync-feld">
                <label htmlFor="sync-prefix">Präfix (optional)</label>
                <input
                  id="sync-prefix"
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </div>
              <div className="sync-feld">
                <label htmlFor="sync-zugang">Access-Key-ID</label>
                <input
                  id="sync-zugang"
                  type="text"
                  value={zugang}
                  onChange={(e) => setZugang(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div className="stapel">
              <div className="auswahl" role="group" aria-label="WebDAV-Authentifizierung">
                <button
                  type="button"
                  aria-pressed={!webdavBearer}
                  onClick={() => setWebdavBearer(false)}
                >
                  Benutzer &amp; Passwort
                </button>
                <button
                  type="button"
                  aria-pressed={webdavBearer}
                  onClick={() => setWebdavBearer(true)}
                >
                  Bearer-Token
                </button>
              </div>
              {!webdavBearer && (
                <div className="sync-feld">
                  <label htmlFor="sync-zugang">Benutzername</label>
                  <input
                    id="sync-zugang"
                    type="text"
                    value={zugang}
                    onChange={(e) => setZugang(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          <div className="sync-raster">
            <div className="sync-feld">
              <label htmlFor="sync-geheimnis">
                {ziel === "s3"
                  ? "Secret Access Key"
                  : webdavBearer
                    ? "Bearer-Token"
                    : "WebDAV-Passwort"}
              </label>
              <input
                id="sync-geheimnis"
                type="password"
                autoComplete="off"
                value={geheimnis}
                placeholder={
                  kannAltesGeheimnisBehalten
                    ? "Im Schlüsselbund gespeichert (leer lassen zum Behalten)"
                    : ""
                }
                onChange={(e) => setGeheimnis(e.target.value)}
              />
            </div>
            <div className="sync-feld">
              <label htmlFor="sync-takt">Sync-Takt (Sekunden)</label>
              <input
                id="sync-takt"
                type="number"
                min={5}
                value={taktS}
                onChange={(e) => setTaktS(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {schritt === 2 && (
        <div className="stapel">
          <Schalter an={e2eAktiv} onWechsel={setE2eAktiv}>
            Ende-zu-Ende-Verschlüsselung (empfohlen)
          </Schalter>
          <p className="sync-hinweis">
            Mit E2E-Verschlüsselung verlässt keine Datei unverschlüsselt dein Gerät. Der
            Wiederherstellungs-Schlüssel wird im System-Schlüsselbund gespeichert — bewahre eine
            Kopie sicher auf, sonst sind entfernte Daten auf einem neuen Gerät nicht lesbar.
          </p>

          {e2eAktiv && (
            <div className="stapel">
              {erzeugterSchluessel ? (
                <div className="sync-schluessel-box">
                  <span className="mono">{erzeugterSchluessel}</span>
                  <button type="button" onClick={() => void schluesselKopieren()}>
                    {kopiert ? "Kopiert" : "Kopieren"}
                  </button>
                </div>
              ) : hatGespeichertenSchluessel ? (
                <p className="klein erfolg">
                  Im System-Schlüsselbund ist bereits ein E2E-Schlüssel gespeichert.
                </p>
              ) : (
                <div className="sync-aktionen">
                  <button type="button" disabled={laeuft} onClick={() => void schluesselErzeugen()}>
                    Schlüssel erzeugen
                  </button>
                </div>
              )}

              <div className="sync-feld">
                <label htmlFor="sync-e2e-eingabe">
                  Vorhandenen Wiederherstellungs-Schlüssel eingeben (optional)
                </label>
                <input
                  id="sync-e2e-eingabe"
                  type="password"
                  autoComplete="off"
                  value={e2eEingabe}
                  placeholder="Nur nötig, um ein weiteres Gerät anzubinden"
                  onChange={(e) => setE2eEingabe(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {schritt === 3 && (
        <div className="stapel">
          <dl className="sync-info-liste">
            <dt>Ziel</dt>
            <dd>{ziel === "s3" ? "S3 / Cloudflare R2" : "WebDAV"}</dd>
            <dt>Adresse</dt>
            <dd className="mono">{endpoint}</dd>
            {ziel === "s3" && (
              <>
                <dt>Bucket</dt>
                <dd className="mono">{bucket}</dd>
              </>
            )}
            <dt>E2E-Schutz</dt>
            <dd>{e2eAktiv ? "Aktiv" : "Aus"}</dd>
            <dt>Schlüsselbund</dt>
            <dd>
              {geheimnis.trim()
                ? "Wird beim Speichern im Schlüsselbund abgelegt"
                : kannAltesGeheimnisBehalten
                  ? "Vorhandenes Geheimnis bleibt gespeichert"
                  : "Kein Geheimnis eingegeben"}
            </dd>
          </dl>

          {zeigeLaden && <p className="klein gedaempft">Speichert und prüft Verbindung …</p>}
          {testErfolg && (
            <p className="klein erfolg" role="status">
              Verbindung erfolgreich getestet und Konfiguration gespeichert.
            </p>
          )}
        </div>
      )}

      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}

      <div className="sync-dialog-fuss">
        <div>
          {schritt > 0 && (
            <button
              type="button"
              disabled={laeuft}
              onClick={() => {
                setFehler(null);
                setSchritt((s) => Math.max(0, s - 1));
              }}
            >
              Zurück
            </button>
          )}
        </div>
        <div className="sync-aktionen">
          {schritt < SCHRITTE.length - 1 ? (
            <button type="button" className="primaer" onClick={weiter}>
              Weiter
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void speichernUndOptionalTesten(false)}
              >
                Ohne Test speichern
              </button>
              <button
                type="button"
                className="primaer"
                disabled={laeuft}
                onClick={() => void speichernUndOptionalTesten(true)}
              >
                {testErfolg ? "Erneut testen" : "Speichern & testen"}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
