import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { zeitpunktText } from "../einstellungen/meldungen";
import {
  standardKonfig,
  syncFehlerText,
  syncV2KonfigLesen,
  syncV2KonfigSpeichern,
  zielName,
  type SelektiverSync,
  type SyncV2KonfigAntwort,
} from "./befehle";
import { KonfliktDialog } from "./KonfliktDialog";
import { syncV2Store } from "./store";
import { SyncAssistent } from "./SyncAssistent";
import { useNachVerzoegerung } from "./SyncPopover";
import "./sync.css";

type LadeStand =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; antwort: SyncV2KonfigAntwort };

export function SyncEinstellungen() {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const zustand = useSyncExternalStore(syncV2Store.abonniere, syncV2Store.zustand);
  const [laden, setLaden] = useState<LadeStand>({ art: "laedt" });
  const zeigeLaden = useNachVerzoegerung(laden.art === "laedt", 200);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [assistentOffen, setAssistentOffen] = useState(false);
  const [konflikteOffen, setKonflikteOffen] = useState(false);
  const [trennenSicher, setTrennenSicher] = useState(false);

  const ladeKonfig = useCallback(async () => {
    setLaden({ art: "laedt" });
    setFehler(null);
    try {
      const antwort = await syncV2KonfigLesen();
      syncV2Store.setzeKonfigAntwort(antwort);
      setLaden({ art: "da", antwort });
    } catch (e) {
      setLaden({ art: "fehler", text: syncFehlerText(e) });
    }
  }, []);

  useEffect(() => {
    void ladeKonfig();
  }, [ladeKonfig]);

  async function aktualisiereSelektiv(teil: Partial<SelektiverSync>) {
    if (laden.art !== "da") return;
    const basis = syncV2Store.zustand().konfigAntwort ?? laden.antwort;
    setSpeichert(true);
    setFehler(null);
    try {
      const neuKonfig = {
        ...basis.konfig,
        selektiv: {
          ...basis.konfig.selektiv,
          ...teil,
          logs: true,
        },
      };
      const antwort = await syncV2KonfigSpeichern({ konfig: neuKonfig });
      syncV2Store.setzeKonfigAntwort(antwort);
      setLaden({ art: "da", antwort });
    } catch (e) {
      setFehler(syncFehlerText(e));
    } finally {
      setSpeichert(false);
    }
  }

  async function trennen() {
    setSpeichert(true);
    setFehler(null);
    try {
      const antwort = await syncV2KonfigSpeichern({
        konfig: standardKonfig(),
        geheimnis_loeschen: true,
      });
      syncV2Store.laufzeitZuruecksetzen();
      syncV2Store.setzeKonfigAntwort(antwort);
      setLaden({ art: "da", antwort });
      setTrennenSicher(false);
    } catch (e) {
      setFehler(syncFehlerText(e));
    } finally {
      setSpeichert(false);
    }
  }

  const aktuelleAntwort = laden.art === "da" ? (zustand.konfigAntwort ?? laden.antwort) : null;
  const konfig = aktuelleAntwort?.konfig ?? null;
  const eingerichtet = konfig !== null && konfig.ziel !== "aus";

  return (
    <section id="e-sync-v2" aria-labelledby="h-sync-v2">
      <h2 id="h-sync-v2">
        <Hilfe
          name="Sync v2 (S3 / R2 & WebDAV)"
          text={tr(
            "Abgleich über eigenen Objektspeicher (S3, Cloudflare R2, Backblaze B2) oder WebDAV mit 3-Wege-Merge und optionaler Ende-zu-Ende-Verschlüsselung. Zugangsdaten liegen im System-Schlüsselbund.",
            "Sync via your own object storage (S3, Cloudflare R2, Backblaze B2) or WebDAV with 3-way merge and optional end-to-end encryption. Credentials are stored in your system keychain.",
          )}
        >
          Sync v2 (S3/R2 &amp; WebDAV)
        </Hilfe>
      </h2>

      {laden.art === "laedt" && zeigeLaden && (
        <p className="gedaempft">{tr("Sync-Einstellungen werden gelesen …", "Loading sync settings …")}</p>
      )}

      {laden.art === "fehler" && (
        <div className="stapel">
          <p className="fehler" role="alert">
            {laden.text}
          </p>
          <div className="sync-aktionen">
            <button type="button" onClick={() => void ladeKonfig()}>
              {tr("Erneut versuchen", "Try again")}
            </button>
          </div>
        </div>
      )}

      {laden.art === "da" && !eingerichtet && (
        <div className="stapel">
          <p className="klein gedaempft">
            {tr(
              "Noch nicht eingerichtet. Verbinde S3/Cloudflare R2 oder WebDAV für automatischen, optional verschlüsselten Geräte-Abgleich.",
              "Not set up yet. Connect S3/Cloudflare R2 or WebDAV for automatic, optionally encrypted device sync.",
            )}
          </p>
          <div className="sync-aktionen">
            <button type="button" className="primaer" onClick={() => setAssistentOffen(true)}>
              {tr("Sync einrichten", "Set up sync")}
            </button>
          </div>
        </div>
      )}

      {laden.art === "da" && eingerichtet && konfig && (
        <div className="stapel">
          <dl className="sync-info-liste">
            <dt>Status</dt>
            <dd>
              {zustand.pausiert ? (
                <span className="status status-offen">{tr("Pausiert", "Paused")}</span>
              ) : zustand.stand === "synchron" ? (
                <span className="status status-geloest">
                  {tr("Synchron", "Synced")}
                  {zustand.zuletzt ? ` · ${zeitpunktText(zustand.zuletzt, new Date())}` : ""}
                </span>
              ) : zustand.stand === "laeuft" ? (
                <span className="status status-laeuft">{tr("Gleicht ab …", "Syncing …")}</span>
              ) : zustand.stand === "offline" ? (
                <span className="status status-offen">{tr("Offline · gleicht später ab", "Offline · will sync later")}</span>
              ) : zustand.stand === "konflikt" ? (
                <span className="status status-hilfe">
                  {tr("Konflikt", "Conflict")} ({zustand.konflikte.length})
                </span>
              ) : (
                <span className="status status-fehler">{tr("Sync-Fehler", "Sync error")}</span>
              )}
            </dd>
            <dt>{tr("Ziel", "Target")}</dt>
            <dd>{zielName(konfig.ziel)}</dd>
            <dt>{tr("Adresse", "Address")}</dt>
            <dd className="mono">{konfig.endpoint}</dd>
            {konfig.ziel === "s3" && (
              <>
                <dt>Bucket</dt>
                <dd className="mono">
                  {konfig.bucket}
                  {konfig.prefix ? ` / ${konfig.prefix}` : ""}
                </dd>
              </>
            )}
            <dt>{tr("Schlüsselbund", "Keychain")}</dt>
            <dd>
              {aktuelleAntwort?.hat_geheimnis
                ? tr("Zugangsdaten gespeichert", "Credentials saved")
                : tr("Geheimnis fehlt", "Secret missing")}
            </dd>
            <dt>{tr("E2E-Verschlüsselung", "E2E encryption")}</dt>
            <dd>
              {konfig.e2e_aktiv
                ? aktuelleAntwort?.hat_e2e_schluessel
                  ? tr("Aktiv (Schlüssel im Schlüsselbund)", "Active (key in keychain)")
                  : tr("Aktiv (Schlüssel fehlt)", "Active (key missing)")
                : tr("Aus", "Off")}
            </dd>
          </dl>

          {(fehler || zustand.fehler) && (
            <p className="klein fehler" role="alert">
              {fehler ?? zustand.fehler}
            </p>
          )}

          <div className="sync-aktionen">
            <button
              type="button"
              className="primaer"
              disabled={zustand.stand === "laeuft" || zustand.pausiert}
              onClick={() => void syncV2Store.jetztAbgleichen()}
            >
              {zustand.stand === "laeuft" ? tr("Gleicht ab …", "Syncing …") : tr("Jetzt abgleichen", "Sync now")}
            </button>
            <button type="button" onClick={() => syncV2Store.togglePause()}>
              {zustand.pausiert ? tr("Fortsetzen", "Resume") : tr("Pause", "Pause")}
            </button>
            {zustand.konflikte.length > 0 && (
              <button type="button" onClick={() => setKonflikteOffen(true)}>
                {tr("Konflikte lösen", "Resolve conflicts")} ({zustand.konflikte.length})
              </button>
            )}
            <button type="button" onClick={() => setAssistentOffen(true)}>
              {tr("Neu einrichten", "Reconfigure")}
            </button>
            <button
              type="button"
              className="gefahr"
              disabled={speichert}
              onClick={() => setTrennenSicher(true)}
            >
              {tr("Trennen", "Disconnect")}
            </button>
          </div>

          {trennenSicher && (
            <div className="sync-trennen-box" role="alert">
              <p className="klein">
                {tr(
                  "Sync-Ziel wirklich trennen? Lokale Dateien bleiben erhalten; die Zugangsdaten werden aus dem System-Schlüsselbund entfernt. Der E2E-Schlüssel bleibt sicherheitshalber gespeichert.",
                  "Disconnect sync target? Local files remain intact; credentials are removed from the system keychain. The E2E key stays saved for safety.",
                )}
              </p>
              <div className="sync-aktionen">
                <button
                  type="button"
                  className="gefahr"
                  disabled={speichert}
                  onClick={() => void trennen()}
                >
                  {tr("Wirklich trennen", "Disconnect")}
                </button>
                <button type="button" disabled={speichert} onClick={() => setTrennenSicher(false)}>
                  {tr("Abbrechen", "Cancel")}
                </button>
              </div>
            </div>
          )}

          <div className="sync-selektiv">
            <h3>{tr("Selektiver Sync", "Selective sync")}</h3>
            <div className="einstellung">
              <div className="einstellung-text">
                <Hilfe
                  name={tr("Lernprotokolle", "Learning logs")}
                  text={tr(
                    "Protokolle (*.jsonl / logs/*) werden immer synchronisiert, damit Kartenstand und Fortschritt konsistent bleiben.",
                    "Logs (*.jsonl / logs/*) are always synced so card state and progress stay consistent.",
                  )}
                >
                  <span className="einstellung-name">{tr("Lernprotokolle (immer aktiv)", "Learning logs (always on)")}</span>
                </Hilfe>
              </div>
              <div className="einstellung-wert">
                <Schalter an disabled onWechsel={() => {}}>
                  Logs
                </Schalter>
              </div>
            </div>
            <div className="einstellung">
              <span className="einstellung-name">{tr("Notizen & LaTeX", "Notes & LaTeX")}</span>
              <Schalter
                an={konfig.selektiv.notizen_latex}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ notizen_latex: w })}
              >
                {tr("Notizen & LaTeX", "Notes & LaTeX")}
              </Schalter>
            </div>
            <div className="einstellung">
              <span className="einstellung-name">PDFs</span>
              <Schalter
                an={konfig.selektiv.pdfs}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ pdfs: w })}
              >
                PDFs
              </Schalter>
            </div>
            <div className="einstellung">
              <span className="einstellung-name">Podcasts &amp; Audio</span>
              <Schalter
                an={konfig.selektiv.podcasts_audio}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ podcasts_audio: w })}
              >
                Podcasts &amp; Audio
              </Schalter>
            </div>
            <div className="einstellung">
              <span className="einstellung-name">{tr("Bilder", "Images")}</span>
              <Schalter
                an={konfig.selektiv.bilder}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ bilder: w })}
              >
                {tr("Bilder", "Images")}
              </Schalter>
            </div>
          </div>
        </div>
      )}

      {assistentOffen && (
        <SyncAssistent
          initial={aktuelleAntwort}
          portal
          onGespeichert={(antwort) => {
            syncV2Store.setzeKonfigAntwort(antwort, true);
            setLaden({ art: "da", antwort });
          }}
          onSchliessen={() => setAssistentOffen(false)}
        />
      )}

      {konflikteOffen && (
        <KonfliktDialog
          konflikte={zustand.konflikte}
          portal
          onGeloest={(pfad) => syncV2Store.konfliktAlsGeloestEntfernen(pfad)}
          onSchliessen={() => setKonflikteOffen(false)}
        />
      )}
    </section>
  );
}
