import { useSyncExternalStore } from "react";
import { podcastPlayer } from "./playerStore";
import { formatKurz, formatiereZeit } from "./typen";
import "./podcast.css";

interface Props {
  onOeffne: (fach: string, slug: string) => void;
}

/** App-wide mini audio bar rendered in Shell layout so playback survives switching views. */
export function PodcastMiniLeiste({ onOeffne }: Props) {
  const z = useSyncExternalStore(podcastPlayer.abonniere, podcastPlayer.zustand);
  if (!z.folge || !z.fach) return null;

  return (
    <aside
      className="podcast-mini-leiste"
      data-testid="podcast-mini-leiste"
      aria-label="Aktive Podcast-Wiedergabe"
    >
      <div className="podcast-mini-titel">
        <strong>{z.folge.titel}</strong>
        <span className="podcast-mini-zeit">
          {formatKurz(z.folge.format)} · {formatiereZeit(z.positionS)} / {formatiereZeit(z.dauerS)}
        </span>
      </div>
      <div className="podcast-aktionen">
        <button type="button" onClick={() => podcastPlayer.versetze(-15)} aria-label="15 Sekunden zurück">
          −15 s
        </button>
        <button type="button" onClick={() => podcastPlayer.umschalten()}>
          {z.laeuft ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={() => podcastPlayer.versetze(15)} aria-label="15 Sekunden vor">
          +15 s
        </button>
        <button type="button" onClick={() => podcastPlayer.naechstesTempo()} aria-label="Tempo wechseln">
          {z.tempo}×
        </button>
        <button
          type="button"
          data-testid="podcast-mini-oeffnen"
          onClick={() => onOeffne(z.fach!, z.folge!.slug)}
        >
          Öffnen
        </button>
        <button
          type="button"
          data-testid="podcast-mini-schliessen"
          aria-label="Mini-Player schließen"
          onClick={() => podcastPlayer.schliessen()}
        >
          Schließen
        </button>
      </div>
    </aside>
  );
}
