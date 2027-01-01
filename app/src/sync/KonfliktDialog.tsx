import { useState } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import {
  syncFehlerText,
  syncV2KonfliktLoesen,
  type BlockWahlDto,
  type DateikonfliktDto,
  type KonfliktLoesungDto,
  type SyncV2KonfliktAntwort,
} from "./befehle";
import { useNachVerzoegerung } from "./SyncPopover";
import "./sync.css";

export interface KonfliktDialogProps {
  konflikte: DateikonfliktDto[];
  portal?: boolean;
  onGeloest: (pfad: string, antwort: SyncV2KonfliktAntwort) => void;
  onSchliessen: () => void;
}

export function KonfliktDialog({
  konflikte,
  portal = false,
  onGeloest,
  onSchliessen,
}: KonfliktDialogProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [index, setIndex] = useState(0);
  const [wahlen, setWahlen] = useState<BlockWahlDto[]>([]);
  const [absatzModus, setAbsatzModus] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const zeigeLaden = useNachVerzoegerung(laeuft, 200);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);

  const sicherIndex = konflikte.length === 0 ? 0 : Math.min(index, konflikte.length - 1);
  const konflikt = konflikte[sicherIndex] ?? null;

  const effektiveWahlen: BlockWahlDto[] = konflikt
    ? konflikt.bloecke.map((_, i) => wahlen[i] ?? "lokal")
    : [];

  function wechsleIndex(neu: number) {
    setIndex(neu);
    setWahlen([]);
    setAbsatzModus(false);
    setHinweis(null);
    setFehler(null);
  }

  async function loese(loesung: KonfliktLoesungDto) {
    if (!konflikt) return;
    setLaeuft(true);
    setFehler(null);
    setHinweis(null);
    try {
      const antwort = await syncV2KonfliktLoesen({
        pfad: konflikt.pfad,
        lokal: konflikt.lokal,
        remote: konflikt.remote,
        markiert: konflikt.markiert,
        loesung,
        ist_binaer: konflikt.ist_binaer,
      });
      setWahlen([]);
      setAbsatzModus(false);
      if (antwort.kopie_pfad) {
        setHinweis(`${tr("Konfliktkopie angelegt:", "Conflict copy created:")} ${antwort.kopie_pfad}`);
      }
      onGeloest(konflikt.pfad, antwort);
    } catch (e) {
      setFehler(syncFehlerText(e));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Dialog
      className="sync-dialog sync-dialog-breit"
      aria-labelledby="konflikt-dialog-titel"
      portal={portal}
      onSchliessen={onSchliessen}
    >
      <div className="sync-dialog-kopf">
        <h2 id="konflikt-dialog-titel">{tr("Sync-Konflikte lösen", "Resolve sync conflicts")}</h2>
        <button type="button" onClick={onSchliessen}>
          {tr("Schließen", "Close")}
        </button>
      </div>

      {!konflikt ? (
        <div className="stapel">
          <p className="klein gedaempft">{tr("Keine offenen Konflikte.", "No open conflicts.")}</p>
          {hinweis && <p className="klein erfolg">{hinweis}</p>}
          <div className="sync-aktionen">
            <button type="button" className="primaer" onClick={onSchliessen}>
              {tr("Fertig", "Done")}
            </button>
          </div>
        </div>
      ) : (
        <div className="stapel">
          <div className="sync-popover-kopf">
            <span className="mono">{konflikt.pfad}</span>
            {konflikte.length > 1 && (
              <div className="sync-aktionen">
                <span className="klein gedaempft">
                  {tr(`${sicherIndex + 1} von ${konflikte.length}`, `${sicherIndex + 1} of ${konflikte.length}`)}
                </span>
                <button
                  type="button"
                  disabled={sicherIndex === 0 || laeuft}
                  onClick={() => wechsleIndex(Math.max(0, sicherIndex - 1))}
                >
                  {tr("Vorheriger", "Previous")}
                </button>
                <button
                  type="button"
                  disabled={sicherIndex >= konflikte.length - 1 || laeuft}
                  onClick={() => wechsleIndex(Math.min(konflikte.length - 1, sicherIndex + 1))}
                >
                  {tr("Nächster", "Next")}
                </button>
              </div>
            )}
          </div>

          {konflikt.ist_binaer ? (
            <p className="sync-hinweis">
              {tr(
                "Diese Datei ist binär. Wähle, welche Version behalten werden soll, oder behalte beide als separate Kopie.",
                "This is a binary file. Choose which version to keep, or keep both as separate copies.",
              )}
            </p>
          ) : absatzModus && konflikt.bloecke.length > 0 ? (
            <div className="konflikt-bloecke">
              {konflikt.bloecke.map((b, i) => {
                const wahl = effektiveWahlen[i];
                const setze = (w: BlockWahlDto) => {
                  setWahlen((alt) => {
                    const neu = konflikt.bloecke.map((_, j) => alt[j] ?? "lokal");
                    neu[i] = w;
                    return neu;
                  });
                };
                return (
                  <div key={b.index} className="konflikt-block">
                    <div className="sync-popover-kopf">
                      <span className="klein">{tr(`Abschnitt ${i + 1}`, `Section ${i + 1}`)}</span>
                      <div className="auswahl" role="group" aria-label={tr(`Wahl für Abschnitt ${i + 1}`, `Choice for section ${i + 1}`)}>
                        <button type="button" aria-pressed={wahl === "lokal"} onClick={() => setze("lokal")}>
                          {tr("Lokal", "Local")}
                        </button>
                        <button type="button" aria-pressed={wahl === "remote"} onClick={() => setze("remote")}>
                          Remote
                        </button>
                        <button type="button" aria-pressed={wahl === "beide"} onClick={() => setze("beide")}>
                          {tr("Beide", "Both")}
                        </button>
                      </div>
                    </div>
                    <div className="konflikt-vergleich">
                      <div className="konflikt-spalte">
                        <div className="konflikt-spalte-kopf">{tr("Lokal", "Local")}</div>
                        <pre className="konflikt-text">{b.lokal || "—"}</pre>
                      </div>
                      <div className="konflikt-spalte">
                        <div className="konflikt-spalte-kopf">Remote</div>
                        <pre className="konflikt-text">{b.remote || "—"}</pre>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="konflikt-vergleich">
              <div className="konflikt-spalte">
                <div className="konflikt-spalte-kopf">{tr("Lokal (dieses Gerät)", "Local (this device)")}</div>
                <pre className="konflikt-text">{konflikt.lokal || "—"}</pre>
              </div>
              <div className="konflikt-spalte">
                <div className="konflikt-spalte-kopf">{tr("Remote (Sync-Ziel)", "Remote (sync target)")}</div>
                <pre className="konflikt-text">{konflikt.remote || "—"}</pre>
              </div>
            </div>
          )}

          {!konflikt.ist_binaer && konflikt.bloecke.length > 0 && (
            <div className="sync-aktionen">
              <button
                type="button"
                disabled={laeuft}
                onClick={() => setAbsatzModus((m) => !m)}
              >
                {absatzModus
                  ? tr("Gesamtansicht zeigen", "Show full view")
                  : tr("Absatzweise zusammenführen", "Merge paragraph by paragraph")}
              </button>
            </div>
          )}

          {zeigeLaden && <p className="klein gedaempft">{tr("Lösung wird gespeichert …", "Saving resolution …")}</p>}
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
          {hinweis && <p className="klein erfolg">{hinweis}</p>}

          <div className="sync-dialog-fuss">
            <div className="sync-aktionen">
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void loese({ strategie: "lokal_behalten" })}
              >
                {tr("Lokal behalten", "Keep local")}
              </button>
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void loese({ strategie: "remote_uebernehmen" })}
              >
                {tr("Remote übernehmen", "Use remote")}
              </button>
            </div>
            <div className="sync-aktionen">
              {!konflikt.ist_binaer && absatzModus && konflikt.bloecke.length > 0 ? (
                <button
                  type="button"
                  className="primaer"
                  disabled={laeuft}
                  onClick={() =>
                    void loese({
                      strategie: "absatzweise_zusammenfuehren",
                      wahlen: effektiveWahlen,
                    })
                  }
                >
                  {tr("Auswahl übernehmen", "Apply selection")}
                </button>
              ) : (
                <button
                  type="button"
                  className="primaer"
                  disabled={laeuft}
                  onClick={() => void loese({ strategie: "beide_behalten" })}
                >
                  {tr("Beide behalten", "Keep both")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
