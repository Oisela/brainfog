import "./buehne.css";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { TafelFlaeche, tauriTafelApi, type TafelApi, type TafelVorlage } from "./TafelBuehne";
import { tafelReiter } from "./tafelReiter";
import { meldeSeite } from "./zustand";

/**
 * The tab "Tafel" (0.8.11, B3): the tafeln a tutor outside the app shows, the newest large, without
 * the app's own tutor beside it. A new one appears here at once (`Buehne`); older ones of today
 * stay reachable with back and forth.
 */
export function TafelSeite({ api = tauriTafelApi }: { api?: TafelApi }) {
  const [sprache] = useAppSprache();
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

  const buehneLabel = uebersetze(sprache, "Große Tafel (ganze Arbeitsfläche)", "Large board (full workspace)");

  if (!t) {
    return (
      <section className="applet-buehne" aria-label={buehneLabel}>
        <p className="gedaempft">
          {uebersetze(
            sprache,
            "Noch keine Tafel auf der Großen Tafel. Zeigt dir der Tutor eine, steht sie hier.",
            "No board on the large board yet. When the tutor shows you one, it appears here.",
          )}
        </p>
        <Vorlagen api={api} offen />
      </section>
    );
  }
  const vorige = uebersetze(sprache, "Vorige Tafel", "Previous board");
  const naechste = uebersetze(sprache, "Nächste Tafel", "Next board");
  return (
    <section className="applet-buehne" aria-label={buehneLabel}>
      <header className="applet-buehne-kopf">
        <h2>{t.titel}</h2>
        <div className="applet-buehne-knoepfe tafel-blaettern">
          <button aria-label={vorige} title={vorige} disabled={i === 0} onClick={() => tafelReiter.waehle(i - 1)}>
            ←
          </button>
          <span className="gedaempft">
            {i + 1} {uebersetze(sprache, "von", "of")} {tafeln.length}
          </span>
          <button
            aria-label={naechste}
            title={naechste}
            disabled={i === tafeln.length - 1}
            onClick={() => tafelReiter.waehle(i + 1)}
          >
            →
          </button>
        </div>
      </header>
      <div className="applet-buehne-flaeche">
        <TafelFlaeche key={`${i}-${tafelReiter.fassung(t.tafel)}`} id={t.tafel} api={api} />
      </div>
      <Vorlagen api={api} />
    </section>
  );
}

/**
 * What a tutor builds quickly (idea of 10. 11.): the templates with their description, each with
 * „Beispiel zeigen“, which puts the template with its example on this tab.
 */
function Vorlagen({ api, offen = false }: { api: TafelApi; offen?: boolean }) {
  const [sprache] = useAppSprache();
  const [liste, setListe] = useState<TafelVorlage[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aktuell = true;
    api.vorlagen?.().then(
      (l) => aktuell && setListe(l),
      (e) => aktuell && setFehler(String(e)),
    );
    return () => {
      aktuell = false;
    };
  }, [api]);
  if (!api.vorlagen || (liste?.length === 0 && !fehler)) return null;
  return (
    <details className="tafel-vorlagen" open={offen}>
      <summary>
        {uebersetze(sprache, "Vorlagen: was der Tutor schnell bauen kann", "Templates: what the tutor can build quickly")}
      </summary>
      <ul>
        {liste?.map((v) => (
          <li key={v.key}>
            <strong>{v.schema.title ?? v.key}</strong>
            {v.schema.description && <span className="klein gedaempft"> {v.schema.description}</span>}{" "}
            <button
              className="verweis"
              onClick={() => {
                setFehler(null);
                api.vorlageZeigen?.(v.key).catch((e) => setFehler(String(e)));
              }}
            >
              {uebersetze(sprache, "Beispiel zeigen", "Show example")}
            </button>
          </li>
        ))}
      </ul>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
    </details>
  );
}
