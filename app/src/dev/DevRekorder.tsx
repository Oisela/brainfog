import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { chat } from "../brett/chat";
import { SymbolBild } from "../design/SymbolBild";
import { sprachAufnahme } from "../sprache/aufnahme";
import { liveModus } from "../sprache/live";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import {
  DEV_META_BESITZER,
  devRekorder,
  findeSnapshotFuerFrage,
  istTutorMikroAktiv,
  leseMikrofonLage,
  RUECKKANAL_EVENT,
  type DevFrage,
  type DevRekorder as DevRekorderSteuerung,
  type MikrofonLage,
} from "./rekorder";

export interface DevRekorderProps {
  rekorder?: DevRekorderSteuerung;
  mikroLage?: () => MikrofonLage;
  metaMikroUmschalten?: (onText: (text: string) => void) => Promise<void>;
  /** Pauses the Tutor (stops live mic + pauses playback) before recording a meta comment. */
  tutorPausieren?: () => Promise<{ warLiveAn: boolean; warAngehalten: boolean }>;
  /** Resumes the Tutor after finishing a meta comment. */
  tutorFortsetzen?: (vorher: { warLiveAn: boolean; warAngehalten: boolean }) => Promise<void>;
  /** Optional level reader override for tests (defaults to the shell's real `mikrofonPegel`). */
  pegelLesen?: () => Promise<number>;
}

async function standardTutorPausieren(): Promise<{ warLiveAn: boolean; warAngehalten: boolean }> {
  const warLiveAn = liveModus.zustand().an;
  const warAngehalten = chat.zustand().angehalten;
  if (!warAngehalten) chat.setze({ angehalten: true });
  if (warLiveAn) await liveModus.aus();
  const aufn = sprachAufnahme.zustand();
  if (aufn.phase === "hoert" && aufn.besitzer && aufn.besitzer !== DEV_META_BESITZER) {
    sprachAufnahme.breche(aufn.besitzer);
  }
  return { warLiveAn, warAngehalten };
}

async function standardTutorFortsetzen(vorher: { warLiveAn: boolean; warAngehalten: boolean }): Promise<void> {
  if (!vorher.warAngehalten) chat.setze({ angehalten: false });
  if (vorher.warLiveAn) await liveModus.ein();
}

/**
 * DEV-only session recorder & local feedback channel inside the orange Test-Vault bar (DR1).
 */
export function DevRekorder({
  rekorder = devRekorder,
  mikroLage = leseMikrofonLage,
  metaMikroUmschalten = (onText) => sprachAufnahme.umschalte(DEV_META_BESITZER, onText),
  tutorPausieren = standardTutorPausieren,
  tutorFortsetzen = standardTutorFortsetzen,
  pegelLesen,
}: DevRekorderProps) {
  if (!import.meta.env.DEV) return null;

  const z = useSyncExternalStore(rekorder.abonniere, rekorder.zustand, rekorder.zustand);
  const [kommentarText, setKommentarText] = useState("");
  const [offeneFrage, setOffeneFrage] = useState<DevFrage | null>(null);
  const [, setMikroTick] = useState(0);
  const [tutorPausiertFuerMeta, setTutorPausiertFuerMeta] = useState(false);
  const vorherStandRef = useRef<{ warLiveAn: boolean; warAngehalten: boolean } | null>(null);

  // Re-render when the tutor voice or shared microphone changes, so the mic guard stays live.
  useEffect(() => {
    const neu = () => setMikroTick((n) => n + 1);
    const a = sprachAufnahme.abonniere(neu);
    const b = liveModus.abonniere(neu);
    const c = chat.abonniere(neu);
    const onRueckkanal = () => rekorder.ladeRueckkanal();
    window.addEventListener(RUECKKANAL_EVENT, onRueckkanal);
    return () => {
      a();
      b();
      c();
      window.removeEventListener(RUECKKANAL_EVENT, onRueckkanal);
    };
  }, [rekorder]);

  const lage = mikroLage();
  const tutorAktiv = istTutorMikroAktiv(lage);
  const metaNimmtAuf = lage.aufnahmePhase === "hoert" && lage.aufnahmeBesitzer === DEV_META_BESITZER;
  const metaSchreibt = lage.aufnahmePhase === "schreibt" && lage.aufnahmeBesitzer === DEV_META_BESITZER;
  const laeuft = z.phase === "laeuft";

  const hatRueckkanal = z.rueckkanal.fixes.length > 0 || z.rueckkanal.fragen.length > 0 || z.letztesPaket !== null;
  const vorschau = offeneFrage ? findeSnapshotFuerFrage(offeneFrage, z.snapshots, z.letztesPaket) : null;

  function sendeTextKommentar(e: FormEvent) {
    e.preventDefault();
    const sauber = kommentarText.trim();
    if (!sauber) return;
    setKommentarText("");
    void rekorder.kommentarHinzufuegen(sauber, "text", "meta");
  }

  async function starteOderStoppeMetaMikro() {
    if (metaSchreibt) return;
    if (!metaNimmtAuf) {
      if (!laeuft) await rekorder.starte();
      const vorher = await tutorPausieren();
      vorherStandRef.current = vorher;
      setTutorPausiertFuerMeta(vorher.warLiveAn || !vorher.warAngehalten);
      await metaMikroUmschalten((text) => {
        void rekorder.kommentarHinzufuegen(text, "sprache", "meta");
      });
      return;
    }
    try {
      await metaMikroUmschalten((text) => {
        void rekorder.kommentarHinzufuegen(text, "sprache", "meta");
      });
    } finally {
      const vorher = vorherStandRef.current;
      vorherStandRef.current = null;
      setTutorPausiertFuerMeta(false);
      if (vorher) await tutorFortsetzen(vorher);
    }
  }

  function allesLoeschen() {
    setOffeneFrage(null);
    rekorder.erledigeUndLoesche();
  }

  const mikroAktiv = metaNimmtAuf || tutorAktiv;
  const letzteKommentare = z.kommentare.slice(-3);

  return (
    <div className="dev-rekorder" role="region" aria-label="Sitzungsrekorder">
      <div className="dev-rekorder-kopf">
        <span
          className={`dev-rekorder-symbol${laeuft ? " aktiv" : ""}`}
          aria-label={laeuft ? "Aufnahme läuft" : "Rekorder bereit"}
          data-testid="rekorder-symbol"
        >
          <span className="dev-rekorder-punkt" aria-hidden="true" />
          <SymbolBild name="mikrofon" groesse={13} />
          <span>{laeuft ? "REC" : "Rekorder"}</span>
        </span>
        <span className="dev-rekorder-zaehler">
          {laeuft
            ? `${z.snapshots.length} Bilder · ${z.kommentare.length} Komm.`
            : z.letztesPaket
              ? `Paket #${z.letztesPaket.paketNr} (${z.letztesPaket.snapshots.length} Bilder)`
              : "Bereit"}
        </span>
      </div>

      <div className="dev-gruppe">
        {!laeuft ? (
          <button
            type="button"
            className="varianten-knopf"
            data-aktion="start"
            onClick={() => void rekorder.starte()}
            title="Aufzeichnung lokal starten (Event-Snapshots, Tutor-Chat, Logs, Kommentare)"
          >
            ▶ Start
          </button>
        ) : (
          <>
            <button
              type="button"
              className="varianten-knopf"
              data-aktion="senden"
              onClick={() => void rekorder.sende()}
              title="Aktuelles Paket lokal speichern und Aufnahme weiterlaufen lassen"
            >
              ↗ Senden
            </button>
            <button
              type="button"
              className="varianten-knopf"
              data-aktion="stopp"
              onClick={() => void rekorder.stoppe()}
              title="Aufzeichnung beenden und Paket lokal speichern"
            >
              ■ Stopp
            </button>
          </>
        )}
      </div>

      <div className={`dev-rekorder-kommentar${metaNimmtAuf ? " meta-aktiv" : ""}`}>
        <div className="dev-rekorder-mikro-zeile">
          <SymbolBild name="mikrofon" groesse={13} />
          <span className="dev-rekorder-mikro">
            {metaNimmtAuf
              ? "Meta aktiv · Tutor pausiert"
              : metaSchreibt
                ? "Kommentar wird gespeichert…"
                : tutorAktiv
                  ? "Tutor-Mikro aktiv · Klick pausiert Tutor"
                  : "Mikro bereit"}
          </span>
        </div>
        {mikroAktiv && (
          <div className="dev-rekorder-pegel" data-testid="rekorder-mikro-pegel">
            <MikrofonPegel aktiv={mikroAktiv} lies={pegelLesen} />
          </div>
        )}
        <div className="dev-gruppe">
          <button
            type="button"
            className={`varianten-knopf${metaNimmtAuf ? " dev-meta-stopp" : ""}`}
            data-aktion="meta-mikro"
            aria-pressed={metaNimmtAuf}
            disabled={metaSchreibt}
            title="Pausiert den Tutor automatisch, nimmt deinen Kommentar + Screenshot auf und schaltet den Tutor danach wieder ein"
            onClick={() => void starteOderStoppeMetaMikro()}
          >
            {metaNimmtAuf
              ? tutorPausiertFuerMeta
                ? "■ Fertig · Weiter mit Tutor"
                : "■ Meta stoppen"
              : "🎤 Meta-Kommentar"}
          </button>
        </div>
        <form className="dev-kommentar-form" onSubmit={sendeTextKommentar}>
          <input
            type="text"
            className="dev-kommentar-eingabe"
            data-feld="kommentar"
            value={kommentarText}
            onChange={(e) => setKommentarText(e.target.value)}
            placeholder="Meta-Kommentar…"
            aria-label="Meta-Kommentar"
          />
          <button type="submit" className="varianten-knopf" title="Kommentar mit Zeitstempel und Snapshot merken">
            +
          </button>
        </form>
        {letzteKommentare.length > 0 && (
          <ul className="dev-kommentar-liste" aria-label="Gespeicherte Meta-Kommentare">
            {letzteKommentare.map((k) => (
              <li key={k.id} className="dev-kommentar-zeile">
                <span className="dev-kommentar-zeit">{k.zeit}</span> {k.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      {z.meldung && (
        <p className="dev-rekorder-meldung" role="status">
          {z.meldung}
        </p>
      )}

      {hatRueckkanal && (
        <div className="dev-rueckkanal">
          <h4>Rückkanal</h4>
          {z.rueckkanal.fixes.length > 0 && (
            <ul className="dev-liste" aria-label="Fixes">
              {z.rueckkanal.fixes.map((fix) => (
                <li key={fix.id} className="dev-fix-zeile">
                  <strong>Fix:</strong> {fix.titel}
                  {fix.beschreibung ? ` – ${fix.beschreibung}` : ""}
                </li>
              ))}
            </ul>
          )}

          {z.rueckkanal.fragen.length > 0 && (
            <ul className="dev-liste" aria-label="Fragen">
              {z.rueckkanal.fragen.map((frage) => (
                <li key={frage.id}>
                  <button
                    type="button"
                    className="varianten-knopf dev-frage-knopf"
                    data-frage-id={frage.id}
                    onClick={() => setOffeneFrage(frage)}
                    title="Zugehörigen Snapshot öffnen"
                  >
                    ? {frage.text}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            className="varianten-knopf"
            data-aktion="loeschen"
            onClick={allesLoeschen}
            title="Lokales Aufzeichnungspaket und Rückkanal vollständig löschen"
          >
            Erledigt / Löschen
          </button>
        </div>
      )}

      {offeneFrage && vorschau && (
        <div className="dev-vorschau" role="dialog" aria-label="Snapshot zur Frage">
          <div className="dev-vorschau-kopf">
            <strong>Frage</strong>
            <button type="button" className="varianten-knopf" onClick={() => setOffeneFrage(null)}>
              Schließen
            </button>
          </div>
          <p className="dev-vorschau-text">{offeneFrage.text}</p>
          {vorschau.snapshot && (
            <p className="dev-vorschau-meta">
              {vorschau.snapshot.zeit} · {vorschau.snapshot.ausloeser} · {vorschau.snapshot.ansicht}
            </p>
          )}
          {vorschau.bildUrl ? (
            <img className="dev-vorschau-bild" src={vorschau.bildUrl} alt={`Snapshot zu: ${offeneFrage.text}`} />
          ) : (
            <p className="dev-vorschau-meta">Kein Bild für diesen Snapshot vorhanden.</p>
          )}
        </div>
      )}
    </div>
  );
}
