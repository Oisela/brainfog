import { useState } from "react";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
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

const SCHRITTE_DE = ["Ziel", "Verbindung", "Verschlüsselung", "Testen"] as const;
const SCHRITTE_EN = ["Target", "Connection", "Encryption", "Test"] as const;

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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const schritte = sprache === "en" ? SCHRITTE_EN : SCHRITTE_DE;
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
          ? tr("Bitte gib einen S3/R2-Endpoint an.", "Please enter an S3/R2 endpoint.")
          : tr("Bitte gib eine WebDAV-Adresse an.", "Please enter a WebDAV address.");
      }
      if (ziel === "s3") {
        if (!bucket.trim()) return tr("Bitte gib einen S3/R2-Bucket an.", "Please enter an S3/R2 bucket.");
        if (!zugang.trim()) return tr("Bitte gib eine Access-Key-ID an.", "Please enter an Access Key ID.");
      } else if (!webdavBearer && !zugang.trim()) {
        return tr("Bitte gib einen WebDAV-Benutzernamen an.", "Please enter a WebDAV username.");
      }
      if (!geheimnis.trim() && !kannAltesGeheimnisBehalten) {
        return ziel === "s3"
          ? tr("Bitte gib deinen Secret Access Key ein.", "Please enter your Secret Access Key.")
          : webdavBearer
            ? tr("Bitte gib dein Bearer-Token ein.", "Please enter your bearer token.")
            : tr("Bitte gib dein WebDAV-Passwort ein.", "Please enter your WebDAV password.");
      }
      const parsedTakt = Number.parseInt(taktS, 10);
      if (!Number.isFinite(parsedTakt) || parsedTakt < 5) {
        return tr("Der Sync-Takt muss mindestens 5 Sekunden betragen.", "The sync interval must be at least 5 seconds.");
      }
    }
    if (
      aktuell === 2 &&
      e2eAktiv &&
      !erzeugterSchluessel &&
      !e2eEingabe.trim() &&
      !hatGespeichertenSchluessel
    ) {
      return tr(
        "Bitte erzeuge einen E2E-Schlüssel, gib einen vorhandenen Wiederherstellungs-Schlüssel ein oder schalte E2E aus.",
        "Please generate an E2E key, enter an existing recovery key, or turn E2E off.",
      );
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
    setSchritt((s) => Math.min(schritte.length - 1, s + 1));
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
      setFehler(tr("Kopieren nicht möglich. Bitte markiere den Schlüssel von Hand.", "Could not copy. Please select the key manually."));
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
              ? tr(
                  " (Konfiguration zurückgesetzt; das vorherige Geheimnis und der E2E-Schlüssel im Schlüsselbund wurden bereits überschrieben und müssen ggf. neu eingegeben werden.)",
                  " (Configuration rolled back; the previous secret and E2E key in the keychain were already overwritten and may need to be re-entered.)",
                )
              : altesGeheimnisUeberschrieben
                ? tr(
                    " (Konfiguration zurückgesetzt; das vorherige Geheimnis im Schlüsselbund wurde bereits überschrieben und muss neu eingegeben werden.)",
                    " (Configuration rolled back; the previous secret in the keychain was already overwritten and needs to be re-entered.)",
                  )
                : alterE2eUeberschrieben
                  ? tr(
                      " (Konfiguration zurückgesetzt; der vorherige E2E-Schlüssel im Schlüsselbund wurde bereits überschrieben und muss ggf. neu eingegeben werden.)",
                      " (Configuration rolled back; the previous E2E key in the keychain was already overwritten and may need to be re-entered.)",
                    )
                  : "";
          setFehler(`${meldung}${hinweis}`);
        } catch {
          // Rollback failed: keep UI and store consistent with what stayed on disk.
          setGespeicherteBasis(gespeichert);
          onGespeichert(gespeichert);
          setFehler(
            `${meldung} ${tr("(Zurücksetzen fehlgeschlagen — Konfiguration bleibt gespeichert.)", "(Rollback failed — configuration remains saved.)")}`,
          );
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
        <h2 id="sync-assistent-titel">{tr("Sync einrichten", "Set up sync")}</h2>
        <button type="button" onClick={onSchliessen}>
          {tr("Schließen", "Close")}
        </button>
      </div>

      <ol className="sync-schritte liste-schlicht" aria-label={tr("Einrichtungsschritte", "Setup steps")}>
        {schritte.map((name, idx) => (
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
            {tr("Wähle, wo dein verschlüsselter Vault-Spiegel gespeichert wird.", "Choose where your encrypted vault mirror is stored.")}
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
                {tr(
                  "Objektspeicher wie Cloudflare R2, Backblaze B2 oder AWS S3.",
                  "Object storage such as Cloudflare R2, Backblaze B2, or AWS S3.",
                )}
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
                {tr(
                  "Eigener Server, Nextcloud, OwnCloud oder NAS mit WebDAV-Zugang.",
                  "Self-hosted server, Nextcloud, ownCloud, or NAS with WebDAV access.",
                )}
              </span>
            </button>
          </div>
          <p className="sync-hinweis">
            {tr(
              "Zugangsdaten und der optionale E2E-Schlüssel landen ausschließlich im System-Schlüsselbund deines Geräts und niemals im Klartext in der Konfiguration.",
              "Credentials and the optional E2E key are stored exclusively in your device's system keychain and never in plain text in the configuration.",
            )}
          </p>
        </div>
      )}

      {schritt === 1 && (
        <div className="stapel">
          <div className="sync-feld">
            <label htmlFor="sync-endpoint">
              {ziel === "s3" ? tr("Endpoint-URL", "Endpoint URL") : tr("WebDAV-Basis-URL", "WebDAV base URL")}
            </label>
            <input
              id="sync-endpoint"
              type="url"
              value={endpoint}
              placeholder={
                ziel === "s3"
                  ? "https://account.r2.cloudflarestorage.com"
                  : "https://cloud.example.com/remote.php/dav/files/name/brainfog"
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
                <label htmlFor="sync-prefix">{tr("Präfix (optional)", "Prefix (optional)")}</label>
                <input
                  id="sync-prefix"
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </div>
              <div className="sync-feld">
                <label htmlFor="sync-zugang">{tr("Access-Key-ID", "Access Key ID")}</label>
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
              <div className="auswahl" role="group" aria-label={tr("WebDAV-Authentifizierung", "WebDAV authentication")}>
                <button
                  type="button"
                  aria-pressed={!webdavBearer}
                  onClick={() => setWebdavBearer(false)}
                >
                  {tr("Benutzer & Passwort", "Username & password")}
                </button>
                <button
                  type="button"
                  aria-pressed={webdavBearer}
                  onClick={() => setWebdavBearer(true)}
                >
                  {tr("Bearer-Token", "Bearer token")}
                </button>
              </div>
              {!webdavBearer && (
                <div className="sync-feld">
                  <label htmlFor="sync-zugang">{tr("Benutzername", "Username")}</label>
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
                    ? tr("Bearer-Token", "Bearer token")
                    : tr("WebDAV-Passwort", "WebDAV password")}
              </label>
              <input
                id="sync-geheimnis"
                type="password"
                autoComplete="off"
                value={geheimnis}
                placeholder={
                  kannAltesGeheimnisBehalten
                    ? tr("Im Schlüsselbund gespeichert (leer lassen zum Behalten)", "Saved in keychain (leave blank to keep)")
                    : ""
                }
                onChange={(e) => setGeheimnis(e.target.value)}
              />
            </div>
            <div className="sync-feld">
              <label htmlFor="sync-takt">{tr("Sync-Takt (Sekunden)", "Sync interval (seconds)")}</label>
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
            {tr("Ende-zu-Ende-Verschlüsselung (empfohlen)", "End-to-end encryption (recommended)")}
          </Schalter>
          <p className="sync-hinweis">
            {tr(
              "Mit E2E-Verschlüsselung verlässt keine Datei unverschlüsselt dein Gerät. Der Wiederherstellungs-Schlüssel wird im System-Schlüsselbund gespeichert — bewahre eine Kopie sicher auf, sonst sind entfernte Daten auf einem neuen Gerät nicht lesbar.",
              "With E2E encryption, no file leaves your device unencrypted. The recovery key is saved in your system keychain — keep a backup copy safe, otherwise remote data cannot be read on a new device.",
            )}
          </p>

          {e2eAktiv && (
            <div className="stapel">
              {erzeugterSchluessel ? (
                <div className="sync-schluessel-box">
                  <span className="mono">{erzeugterSchluessel}</span>
                  <button type="button" onClick={() => void schluesselKopieren()}>
                    {kopiert ? tr("Kopiert", "Copied") : tr("Kopieren", "Copy")}
                  </button>
                </div>
              ) : hatGespeichertenSchluessel ? (
                <p className="klein erfolg">
                  {tr(
                    "Im System-Schlüsselbund ist bereits ein E2E-Schlüssel gespeichert.",
                    "An E2E key is already saved in the system keychain.",
                  )}
                </p>
              ) : (
                <div className="sync-aktionen">
                  <button type="button" disabled={laeuft} onClick={() => void schluesselErzeugen()}>
                    {tr("Schlüssel erzeugen", "Generate key")}
                  </button>
                </div>
              )}

              <div className="sync-feld">
                <label htmlFor="sync-e2e-eingabe">
                  {tr(
                    "Vorhandenen Wiederherstellungs-Schlüssel eingeben (optional)",
                    "Enter existing recovery key (optional)",
                  )}
                </label>
                <input
                  id="sync-e2e-eingabe"
                  type="password"
                  autoComplete="off"
                  value={e2eEingabe}
                  placeholder={tr("Nur nötig, um ein weiteres Gerät anzubinden", "Only needed to link another device")}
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
            <dt>{tr("Ziel", "Target")}</dt>
            <dd>{ziel === "s3" ? "S3 / Cloudflare R2" : "WebDAV"}</dd>
            <dt>{tr("Adresse", "Address")}</dt>
            <dd className="mono">{endpoint}</dd>
            {ziel === "s3" && (
              <>
                <dt>Bucket</dt>
                <dd className="mono">{bucket}</dd>
              </>
            )}
            <dt>{tr("E2E-Schutz", "E2E protection")}</dt>
            <dd>{e2eAktiv ? tr("Aktiv", "Active") : tr("Aus", "Off")}</dd>
            <dt>{tr("Schlüsselbund", "Keychain")}</dt>
            <dd>
              {geheimnis.trim()
                ? tr("Wird beim Speichern im Schlüsselbund abgelegt", "Will be saved to keychain on save")
                : kannAltesGeheimnisBehalten
                  ? tr("Vorhandenes Geheimnis bleibt gespeichert", "Existing secret remains saved")
                  : tr("Kein Geheimnis eingegeben", "No secret entered")}
            </dd>
          </dl>

          {zeigeLaden && <p className="klein gedaempft">{tr("Speichert und prüft Verbindung …", "Saving and testing connection …")}</p>}
          {testErfolg && (
            <p className="klein erfolg" role="status">
              {tr("Verbindung erfolgreich getestet und Konfiguration gespeichert.", "Connection tested successfully and configuration saved.")}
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
              {tr("Zurück", "Back")}
            </button>
          )}
        </div>
        <div className="sync-aktionen">
          {schritt < schritte.length - 1 ? (
            <button type="button" className="primaer" onClick={weiter}>
              {tr("Weiter", "Next")}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void speichernUndOptionalTesten(false)}
              >
                {tr("Ohne Test speichern", "Save without testing")}
              </button>
              <button
                type="button"
                className="primaer"
                disabled={laeuft}
                onClick={() => void speichernUndOptionalTesten(true)}
              >
                {testErfolg ? tr("Erneut testen", "Test again") : tr("Speichern & testen", "Save & test")}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
