import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { podcastExportieren, podcastLesezeichenHinzufuegen, podcastLesezeichenLoeschen } from "./api";
import { podcastPlayer } from "./playerStore";
import {
  aktiverTurnIndex,
  formatKurz,
  formatiereZeit,
  TEMPI,
  type PodcastFolge,
} from "./typen";
import "./podcast.css";

interface Props {
  fachId: string;
  folge: PodcastFolge;
  audioUrl: string | null;
  onZurueck: () => void;
  onAktualisiert: (folge: PodcastFolge) => void;
}

export function PodcastPlayer({ fachId, folge, audioUrl, onZurueck, onAktualisiert }: Props) {
  const zustand = useSyncExternalStore(podcastPlayer.abonniere, podcastPlayer.zustand);
  const istAktiv = zustand.folge?.slug === folge.slug && zustand.fach === fachId;
  const positionS = istAktiv ? zustand.positionS : folge.gehoert_s;
  const dauerS = istAktiv && zustand.dauerS > 0 ? zustand.dauerS : folge.dauer_s;
  const laeuft = istAktiv && zustand.laeuft;

  const [lesezeichen, setLesezeichen] = useState(folge.lesezeichen);
  const [frage, setFrage] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const aktivRef = useRef(true);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  const aktivTurn = aktiverTurnIndex(folge.kapitel, positionS);
  const aktuellesZitat =
    aktivTurn !== null ? folge.kapitel[aktivTurn.kapitel]?.turns[aktivTurn.turn]?.text ?? "" : "";

  const starteOderUmschalte = async () => {
    setFehler(null);
    if (!istAktiv) {
      await podcastPlayer.oeffnen(fachId, folge, audioUrl, true);
    } else {
      podcastPlayer.umschalten();
    }
  };

  const springe = async (sekunden: number) => {
    if (!istAktiv) {
      await podcastPlayer.oeffnen(fachId, folge, audioUrl, false);
      if (!aktivRef.current) return;
    }
    podcastPlayer.springeZu(sekunden);
  };

  const tastaturRef = useRef({ audioUrl, positionS, starteOderUmschalte, springe });
  tastaturRef.current = { audioUrl, positionS, starteOderUmschalte, springe };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (istTextEingabeAktiv(e) || istTextEingabeAktiv(document.activeElement)) return;
      const { audioUrl: url, positionS: pos, starteOderUmschalte: toggle, springe: seek } = tastaturRef.current;
      if (!url) return;
      if (e.key === " ") {
        if (e.target instanceof Element && e.target.closest("button, a[href]")) return;
        e.preventDefault();
        void toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        void seek(Math.max(0, pos - 15));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        void seek(pos + 15);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const stelleMerken = async () => {
    setFehler(null);
    try {
      const neu = await podcastLesezeichenHinzufuegen(
        fachId,
        folge.slug,
        positionS,
        aktuellesZitat || folge.titel,
        frage.trim() || null,
      );
      if (!aktivRef.current) return;
      setLesezeichen(neu.lesezeichen);
      setFrage("");
      setMeldung(`Stelle bei ${formatiereZeit(positionS)} gemerkt.`);
      podcastPlayer.aktualisiereFolge(neu);
      onAktualisiert(neu);
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  const lesezeichenEntfernen = async (id: string) => {
    try {
      const neu = await podcastLesezeichenLoeschen(fachId, folge.slug, id);
      if (!aktivRef.current) return;
      setLesezeichen(neu.lesezeichen);
      podcastPlayer.aktualisiereFolge(neu);
      onAktualisiert(neu);
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  const exportieren = async () => {
    setFehler(null);
    setMeldung(null);
    const ext = folge.audio_datei?.toLowerCase().endsWith(".mp3") ? "mp3" : "wav";
    try {
      const ziel = await save({
        title: "Podcast exportieren",
        defaultPath: `${folge.slug}.${ext}`,
        filters: [{ name: ext === "mp3" ? "MP3-Audio" : "WAV-Audio", extensions: [ext] }],
      });
      if (!aktivRef.current || !ziel) return;
      const erg = await podcastExportieren(fachId, folge.slug, ziel);
      if (!aktivRef.current) return;
      setMeldung(`Exportiert als ${erg.format.toUpperCase()} (${erg.pfad}).`);
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="podcast-ansicht" data-testid="podcast-player" aria-label={folge.titel}>
      <div className="podcast-kopf">
        <div>
          <h2>{folge.titel}</h2>
          <div className="podcast-meta">
            <span className="podcast-badge">{formatKurz(folge.format)}</span>
            <span>{formatiereZeit(dauerS)}</span>
            <span>{folge.kapitel.length} Kapitel</span>
          </div>
        </div>
        <div className="podcast-aktionen">
          <button type="button" onClick={() => void exportieren()} disabled={!folge.audio_datei}>
            {folge.audio_datei?.toLowerCase().endsWith(".mp3") ? "Als MP3 exportieren" : "Audio exportieren"}
          </button>
          <button type="button" onClick={onZurueck}>
            Zurück zur Liste
          </button>
        </div>
      </div>

      {(fehler || zustand.fehler) && (
        <div className="podcast-fehler" role="alert">
          <p>{fehler || zustand.fehler}</p>
        </div>
      )}

      {meldung && (
        <div className="podcast-hinweis" role="status">
          <p>{meldung}</p>
        </div>
      )}

      <div className="podcast-player-steuerung">
        <div className="podcast-aktionen">
          <button
            type="button"
            className="primaer"
            onClick={() => void starteOderUmschalte()}
            disabled={!audioUrl}
          >
            {laeuft ? "Pause" : "Abspielen"}
          </button>
          <button type="button" onClick={() => void springe(Math.max(0, positionS - 15))}>
            −15 s
          </button>
          <button type="button" onClick={() => void springe(positionS + 15)}>
            +15 s
          </button>
          <select
            className="podcast-select"
            aria-label="Wiedergabetempo"
            value={zustand.tempo}
            onChange={(e) => podcastPlayer.tempoSetzen(Number(e.target.value))}
          >
            {TEMPI.map((t) => (
              <option key={t} value={t}>
                {t}×
              </option>
            ))}
          </select>
        </div>

        <input
          type="range"
          className="podcast-slider"
          aria-label="Wiedergabeposition"
          min={0}
          max={Math.max(1, dauerS)}
          step={0.5}
          value={Math.min(positionS, Math.max(1, dauerS))}
          onChange={(e) => void springe(Number(e.target.value))}
        />
        <div className="podcast-meta">
          <span>{formatiereZeit(positionS)}</span>
          <span>{formatiereZeit(dauerS)}</span>
        </div>
      </div>

      {folge.kapitel.length > 0 && (
        <div className="podcast-feld">
          <span className="podcast-label">Kapitel</span>
          <div className="podcast-kapitel-liste">
            {folge.kapitel.map((k, idx) => (
              <button key={idx} type="button" onClick={() => void springe(k.start_s)}>
                {formatiereZeit(k.start_s)} · {k.titel}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="podcast-feld">
        <span className="podcast-label">Lesezeichen</span>
        <div className="podcast-aktionen">
          <input
            type="text"
            className="podcast-eingabe"
            aria-label="Notiz oder Frage zum Lesezeichen"
            value={frage}
            onChange={(e) => setFrage(e.target.value)}
            placeholder="Kurze Frage oder Notiz (optional)"
          />
          <button type="button" onClick={() => void stelleMerken()}>
            Stelle merken
          </button>
        </div>
        {lesezeichen.length > 0 && (
          <ul className="podcast-lesezeichen-liste">
            {lesezeichen.map((lz) => (
              <li key={lz.id} className="podcast-lesezeichen">
                <div>
                  <div className="podcast-meta">
                    <button type="button" className="verweis" onClick={() => void springe(lz.zeit_s)}>
                      {formatiereZeit(lz.zeit_s)}
                    </button>
                    {lz.frage && <strong>{lz.frage}</strong>}
                  </div>
                  <span>{lz.zitat}</span>
                </div>
                <button type="button" onClick={() => void lesezeichenEntfernen(lz.id)}>
                  Entfernen
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="podcast-feld">
        <span className="podcast-label">Transkript</span>
        <div className="podcast-transkript">
          {folge.kapitel.map((kap, ki) =>
            kap.turns.map((turn, ti) => {
              const aktiv = aktivTurn?.kapitel === ki && aktivTurn?.turn === ti;
              return (
                <button
                  key={`${ki}-${ti}`}
                  type="button"
                  className="podcast-turn"
                  data-aktiv={aktiv}
                  onClick={() => void springe(turn.start_s)}
                >
                  <div className="podcast-meta">
                    <strong>{turn.sprecher}</strong>
                    <span>{formatiereZeit(turn.start_s)}</span>
                    {turn.pause_nach_s && turn.pause_nach_s > 0 && (
                      <span className="podcast-badge">{Math.round(turn.pause_nach_s)} s Pause</span>
                    )}
                  </div>
                  <span>{turn.text}</span>
                </button>
              );
            }),
          )}
        </div>
      </div>
    </section>
  );
}
