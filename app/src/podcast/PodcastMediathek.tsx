import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  podcastAudioPfad,
  podcastFolgeLaden,
  podcastFolgenListe,
  podcastJobAbbrechen,
  podcastJobStand,
  podcastLoeschen,
} from "./api";
import { PodcastGenerator } from "./PodcastGenerator";
import { PodcastPlayer } from "./PodcastPlayer";
import { podcastPlayer } from "./playerStore";
import {
  formatKurz,
  formatiereZeit,
  fortschrittProzent,
  type PodcastFolge,
  type PodcastJobStand,
} from "./typen";
import "./podcast.css";

interface Props {
  fachId: string;
  fachTitel: string;
  startSlug?: string | null;
}

export function PodcastMediathek({ fachId, fachTitel, startSlug = null }: Props) {
  const [folgen, setFolgen] = useState<PodcastFolge[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [zeigeLaden, setZeigeLaden] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [modus, setModus] = useState<"liste" | "generator" | "player">("liste");
  const [offeneFolge, setOffeneFolge] = useState<PodcastFolge | null>(null);
  const [offeneUrl, setOffeneUrl] = useState<string | null>(null);
  const [job, setJob] = useState<PodcastJobStand | null>(null);
  const [sicherLoeschen, setSicherLoeschen] = useState<string | null>(null);
  const aktivRef = useRef(true);
  const verbrauchtStartSlugRef = useRef<string | null>(null);

  const laden = useCallback(async () => {
    setLaedt(true);
    setFehler(null);
    const timer = window.setTimeout(() => {
      if (aktivRef.current) setZeigeLaden(true);
    }, 200);
    try {
      const liste = await podcastFolgenListe(fachId);
      if (!aktivRef.current) return;
      setFolgen(liste);
      const startKey = startSlug ? `${fachId}:${startSlug}` : null;
      if (startKey && verbrauchtStartSlugRef.current !== startKey) {
        // Consume each (fachId, startSlug) once so later reloads stay in list/generator view.
        verbrauchtStartSlugRef.current = startKey;
        const ziel = liste.find((f) => f.slug === startSlug);
        if (ziel) {
          const pfad = await podcastAudioPfad(fachId, ziel.slug).catch(() => null);
          if (!aktivRef.current) return;
          setOffeneFolge(ziel);
          setOffeneUrl(pfad ? convertFileSrc(pfad) : null);
          setModus("player");
        }
      } else if (!startKey) {
        verbrauchtStartSlugRef.current = null;
      }
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    } finally {
      window.clearTimeout(timer);
      if (aktivRef.current) {
        setLaedt(false);
        setZeigeLaden(false);
      }
    }
  }, [fachId, startSlug]);

  useEffect(() => {
    aktivRef.current = true;
    void laden();
    void podcastJobStand().then(
      (s) => {
        if (aktivRef.current && s && s.fach === fachId && s.status === "laeuft") setJob(s);
      },
      () => {},
    );
    return () => {
      aktivRef.current = false;
    };
  }, [fachId, laden]);

  useEffect(() => {
    if (!job || job.status !== "laeuft") return;
    const timer = window.setInterval(() => {
      void podcastJobStand().then(
        (s) => {
          if (!aktivRef.current) return;
          setJob(s && s.fach === fachId ? s : null);
          if (s && s.fach === fachId && s.status === "fertig") void laden();
        },
        () => {},
      );
    }, 800);
    return () => window.clearInterval(timer);
  }, [job, fachId, laden]);

  const folgeOeffnen = async (folge: PodcastFolge, autoPlay = false, neuLaden = false) => {
    let ziel = folge;
    if (neuLaden) {
      try {
        ziel = await podcastFolgeLaden(fachId, folge.slug);
      } catch (e) {
        if (aktivRef.current) {
          setFehler(e instanceof Error ? e.message : String(e));
          setModus("liste");
        }
        return;
      }
    }
    const pfad = await podcastAudioPfad(fachId, ziel.slug).catch(() => null);
    if (!aktivRef.current) return;
    const url = pfad ? convertFileSrc(pfad) : null;
    if (autoPlay && url) {
      await podcastPlayer.oeffnen(fachId, ziel, url, true);
    }
    setOffeneFolge(ziel);
    setOffeneUrl(url);
    setModus("player");
  };

  const loeschen = async (slug: string) => {
    try {
      await podcastLoeschen(fachId, slug);
      setSicherLoeschen(null);
      if (podcastPlayer.zustand().folge?.slug === slug) podcastPlayer.schliessen();
      await laden();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  if (modus === "generator") {
    return (
      <PodcastGenerator
        fachId={fachId}
        fachTitel={fachTitel}
        onAbbrechen={() => {
          setModus("liste");
          void podcastJobStand().then(
            (s) => {
              if (aktivRef.current) setJob(s && s.fach === fachId && s.status === "laeuft" ? s : null);
            },
            () => {},
          );
        }}
        onFertig={(folge) => {
          void laden();
          void folgeOeffnen(folge, false, true);
        }}
      />
    );
  }

  if (modus === "player" && offeneFolge) {
    return (
      <PodcastPlayer
        key={`${fachId}:${offeneFolge.slug}`}
        fachId={fachId}
        folge={offeneFolge}
        audioUrl={offeneUrl}
        onZurueck={() => {
          setModus("liste");
          void laden();
        }}
        onAktualisiert={(neu) => setOffeneFolge(neu)}
      />
    );
  }

  return (
    <section
      className="podcast-ansicht"
      role="tabpanel"
      aria-label="Podcasts"
      data-testid="podcast-mediathek"
    >
      <div className="podcast-kopf">
        <h2>Podcasts · {fachTitel}</h2>
        {(laedt || fehler !== null || folgen.length > 0) && (
          <button type="button" className="primaer" onClick={() => setModus("generator")}>
            Neuer Podcast
          </button>
        )}
      </div>

      {job && job.status === "laeuft" && (
        <div className="podcast-job" role="status">
          <div className="podcast-job-zeile">
            <span>
              {job.titel}: {job.meldung}
            </span>
            <button type="button" onClick={() => void podcastJobAbbrechen()}>
              Abbrechen
            </button>
          </div>
          <div className="podcast-fortschritt-balken">
            <div
              className="podcast-fortschritt-fuellung"
              style={{
                width: `${job.kapitel_gesamt > 0 ? Math.round((job.kapitel_fertig / job.kapitel_gesamt) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {fehler && (
        <div className="podcast-fehler" role="alert">
          <p>Die Podcast-Folgen konnten nicht geladen werden: {fehler}</p>
          <div className="podcast-aktionen">
            <button type="button" onClick={() => void laden()}>
              Erneut versuchen
            </button>
          </div>
        </div>
      )}

      {laedt && zeigeLaden && !fehler && (
        <p className="gedaempft" role="status">
          Podcast-Folgen werden geladen …
        </p>
      )}

      {!laedt && !fehler && folgen.length === 0 && (
        <div className="podcast-leer">
          <p>Noch keine Podcast-Folgen in diesem Fach.</p>
          <p className="gedaempft">
            Verwandle Themen, Notizen oder Skript-Abschnitte in ein Gespräch, Briefing oder Prüfungs-Drill.
          </p>
          <div className="podcast-aktionen">
            <button type="button" className="primaer" onClick={() => setModus("generator")}>
              Neuer Podcast
            </button>
          </div>
        </div>
      )}

      {!laedt && !fehler && folgen.length > 0 && (
        <ul className="podcast-liste">
          {folgen.map((f) => {
            const prozent = fortschrittProzent(f.gehoert_s, f.dauer_s);
            return (
              <li key={f.slug} className="podcast-zeile">
                <div className="podcast-zeile-info">
                  <span className="podcast-zeile-titel">{f.titel}</span>
                  <div className="podcast-meta">
                    <span className="podcast-badge">{formatKurz(f.format)}</span>
                    <span>{formatiereZeit(f.dauer_s)}</span>
                    <span>gehört {prozent} %</span>
                    <span>{f.audio_datei ? "Audio bereit" : "Nur Skript"}</span>
                  </div>
                </div>
                <div className="podcast-aktionen">
                  <button
                    type="button"
                    onClick={() => void folgeOeffnen(f, Boolean(f.audio_datei))}
                  >
                    {f.audio_datei ? "Abspielen" : "Öffnen"}
                  </button>
                  {sicherLoeschen === f.slug ? (
                    <>
                      <button
                        type="button"
                        className="gefahr"
                        onClick={() => void loeschen(f.slug)}
                      >
                        Wirklich löschen
                      </button>
                      <button type="button" onClick={() => setSicherLoeschen(null)}>
                        Abbrechen
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setSicherLoeschen(f.slug)}>
                      Löschen
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
