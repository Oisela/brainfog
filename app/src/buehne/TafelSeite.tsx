import "./buehne.css";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { TafelFlaeche, tauriTafelApi, type TafelApi } from "./TafelBuehne";
import { tafelReiter } from "./tafelReiter";
import { meldeSeite } from "./zustand";

/**
 * The tab "Tafel" (0.8.11, B3): the tafeln a tutor outside the app shows, the newest large, without
 * the app's own tutor beside it. A new one appears here at once (`Buehne`); older ones of today
 * stay reachable with back and forth.
 */
export function TafelSeite({ api = tauriTafelApi }: { api?: TafelApi }) {
  const { tafeln, pos, neu } = useSyncExternalStore(tafelReiter.abonniere, tafelReiter.stand);
  const i = pos ?? tafeln.length - 1;
  const t = tafeln[i] ?? null;

  // Before paint, so the dot in the header does not flash for a tafel that is on screen.
  useLayoutEffect(() => {
    if (neu) tafelReiter.gesehen();
  }, [neu]);
  // Reported like the window's content, so `wo_bin_ich` and `buehne_bild` know the tafel.
  useEffect(() => {
    meldeSeite(t);
    return () => meldeSeite(null);
  }, [t]);

  if (!t) {
    return (
      <section className="applet-buehne" aria-label="Tafel">
        <p className="gedaempft">Noch keine Tafel. Zeigt dir der Tutor eine, steht sie hier.</p>
      </section>
    );
  }
  return (
    <section className="applet-buehne" aria-label="Tafel">
      <header className="applet-buehne-kopf">
        <h2>{t.titel}</h2>
        <div className="applet-buehne-knoepfe tafel-blaettern">
          <button aria-label="Vorige Tafel" title="Vorige Tafel" disabled={i === 0} onClick={() => tafelReiter.waehle(i - 1)}>
            ←
          </button>
          <span className="gedaempft">
            {i + 1} von {tafeln.length}
          </span>
          <button aria-label="Nächste Tafel" title="Nächste Tafel" disabled={i === tafeln.length - 1} onClick={() => tafelReiter.waehle(i + 1)}>
            →
          </button>
        </div>
      </header>
      <div className="applet-buehne-flaeche">
        <TafelFlaeche key={`${i}-${tafelReiter.fassung(t.tafel)}`} id={t.tafel} api={api} />
      </div>
    </section>
  );
}
