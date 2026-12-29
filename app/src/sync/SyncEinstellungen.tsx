import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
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
          text="Abgleich über eigenen Objektspeicher (S3, Cloudflare R2, Backblaze B2) oder WebDAV mit 3-Wege-Merge und optionaler Ende-zu-Ende-Verschlüsselung. Zugangsdaten liegen im System-Schlüsselbund."
        >
          Sync v2 (S3/R2 &amp; WebDAV)
        </Hilfe>
      </h2>

      {laden.art === "laedt" && zeigeLaden && (
        <p className="gedaempft">Sync-Einstellungen werden gelesen …</p>
      )}

      {laden.art === "fehler" && (
        <div className="stapel">
          <p className="fehler" role="alert">
            {laden.text}
          </p>
          <div className="sync-aktionen">
            <button type="button" onClick={() => void ladeKonfig()}>
              Erneut versuchen
            </button>
          </div>
        </div>
      )}

      {laden.art === "da" && !eingerichtet && (
        <div className="stapel">
          <p className="klein gedaempft">
            Noch nicht eingerichtet. Verbinde S3/Cloudflare R2 oder WebDAV für automatischen,
            optional verschlüsselten Geräte-Abgleich.
          </p>
          <div className="sync-aktionen">
            <button type="button" className="primaer" onClick={() => setAssistentOffen(true)}>
              Sync einrichten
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
                <span className="status status-offen">Pausiert</span>
              ) : zustand.stand === "synchron" ? (
                <span className="status status-geloest">
                  Synchron
                  {zustand.zuletzt ? ` · ${zeitpunktText(zustand.zuletzt, new Date())}` : ""}
                </span>
              ) : zustand.stand === "laeuft" ? (
                <span className="status status-laeuft">Gleicht ab …</span>
              ) : zustand.stand === "offline" ? (
                <span className="status status-offen">Offline · gleicht später ab</span>
              ) : zustand.stand === "konflikt" ? (
                <span className="status status-hilfe">
                  Konflikt ({zustand.konflikte.length})
                </span>
              ) : (
                <span className="status status-fehler">Sync-Fehler</span>
              )}
            </dd>
            <dt>Ziel</dt>
            <dd>{zielName(konfig.ziel)}</dd>
            <dt>Adresse</dt>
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
            <dt>Schlüsselbund</dt>
            <dd>{aktuelleAntwort?.hat_geheimnis ? "Zugangsdaten gespeichert" : "Geheimnis fehlt"}</dd>
            <dt>E2E-Verschlüsselung</dt>
            <dd>
              {konfig.e2e_aktiv
                ? aktuelleAntwort?.hat_e2e_schluessel
                  ? "Aktiv (Schlüssel im Schlüsselbund)"
                  : "Aktiv (Schlüssel fehlt)"
                : "Aus"}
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
              {zustand.stand === "laeuft" ? "Gleicht ab …" : "Jetzt abgleichen"}
            </button>
            <button type="button" onClick={() => syncV2Store.togglePause()}>
              {zustand.pausiert ? "Fortsetzen" : "Pause"}
            </button>
            {zustand.konflikte.length > 0 && (
              <button type="button" onClick={() => setKonflikteOffen(true)}>
                Konflikte lösen ({zustand.konflikte.length})
              </button>
            )}
            <button type="button" onClick={() => setAssistentOffen(true)}>
              Neu einrichten
            </button>
            <button
              type="button"
              className="gefahr"
              disabled={speichert}
              onClick={() => setTrennenSicher(true)}
            >
              Trennen
            </button>
          </div>

          {trennenSicher && (
            <div className="sync-trennen-box" role="alert">
              <p className="klein">
                Sync-Ziel wirklich trennen? Lokale Dateien bleiben erhalten; die Zugangsdaten werden
                aus dem System-Schlüsselbund entfernt. Der E2E-Schlüssel bleibt sicherheitshalber
                gespeichert.
              </p>
              <div className="sync-aktionen">
                <button
                  type="button"
                  className="gefahr"
                  disabled={speichert}
                  onClick={() => void trennen()}
                >
                  Wirklich trennen
                </button>
                <button type="button" disabled={speichert} onClick={() => setTrennenSicher(false)}>
                  Abbrechen
                </button>
              </div>
            </div>
          )}

          <div className="sync-selektiv">
            <h3>Selektiver Sync</h3>
            <div className="einstellung">
              <div className="einstellung-text">
                <Hilfe
                  name="Lernprotokolle"
                  text="Protokolle (*.jsonl / logs/*) werden immer synchronisiert, damit Kartenstand und Fortschritt konsistent bleiben."
                >
                  <span className="einstellung-name">Lernprotokolle (immer aktiv)</span>
                </Hilfe>
              </div>
              <div className="einstellung-wert">
                <Schalter an disabled onWechsel={() => {}}>
                  Logs
                </Schalter>
              </div>
            </div>
            <div className="einstellung">
              <span className="einstellung-name">Notizen &amp; LaTeX</span>
              <Schalter
                an={konfig.selektiv.notizen_latex}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ notizen_latex: w })}
              >
                Notizen &amp; LaTeX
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
              <span className="einstellung-name">Bilder</span>
              <Schalter
                an={konfig.selektiv.bilder}
                disabled={speichert}
                onWechsel={(w) => void aktualisiereSelektiv({ bilder: w })}
              >
                Bilder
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
