import { useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { podcastPlayer } from "./playerStore";
import { formatKurz, formatiereZeit } from "./typen";
import "./podcast.css";

interface Props {
  onOeffne: (fach: string, slug: string) => void;
}

/** App-wide mini audio bar rendered in Shell layout so playback survives switching views. */
export function PodcastMiniLeiste({ onOeffne }: Props) {
  const [sprache] = useAppSprache();
  const z = useSyncExternalStore(podcastPlayer.abonniere, podcastPlayer.zustand);
  if (!z.folge || !z.fach) return null;

  return (
    <aside
      className="podcast-mini-leiste"
      data-testid="podcast-mini-leiste"
      aria-label={uebersetze(sprache, "Aktive Podcast-Wiedergabe", "Active podcast playback")}
    >
      <div className="podcast-mini-titel">
        <strong>{z.folge.titel}</strong>
        <span className="podcast-mini-zeit">
          {formatKurz(z.folge.format, sprache)} · {formatiereZeit(z.positionS)} / {formatiereZeit(z.dauerS)}
        </span>
      </div>
      <div className="podcast-aktionen">
        <button
          type="button"
          onClick={() => podcastPlayer.versetze(-15)}
          aria-label={uebersetze(sprache, "15 Sekunden zurück", "Back 15 seconds")}
        >
          −15 s
        </button>
        <button type="button" onClick={() => podcastPlayer.umschalten()}>
          {z.laeuft ? uebersetze(sprache, "Pause", "Pause") : uebersetze(sprache, "Play", "Play")}
        </button>
        <button
          type="button"
          onClick={() => podcastPlayer.versetze(15)}
          aria-label={uebersetze(sprache, "15 Sekunden vor", "Forward 15 seconds")}
        >
          +15 s
        </button>
        <button
          type="button"
          onClick={() => podcastPlayer.naechstesTempo()}
          aria-label={uebersetze(sprache, "Tempo wechseln", "Change playback speed")}
        >
          {z.tempo}×
        </button>
        <button
          type="button"
          data-testid="podcast-mini-oeffnen"
          onClick={() => onOeffne(z.fach!, z.folge!.slug)}
        >
          {uebersetze(sprache, "Öffnen", "Open")}
        </button>
        <button
          type="button"
          data-testid="podcast-mini-schliessen"
          aria-label={uebersetze(sprache, "Mini-Player schließen", "Close mini player")}
          onClick={() => podcastPlayer.schliessen()}
        >
          {uebersetze(sprache, "Schließen", "Close")}
        </button>
      </div>
    </aside>
  );
}
