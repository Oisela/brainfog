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
  type PodcastFormat,
  type PodcastJobStand,
} from "./typen";
import "./podcast.css";

interface Props {
  fachId: string;
  fachTitel: string;
  startSlug?: string | null;
}

type FormatFilter = "alle" | PodcastFormat;

const FORMAT_FILTER: readonly [FormatFilter, string][] = [
  ["alle", "Alle"],
  ["gespraech", formatKurz("gespraech")],
  ["briefing", formatKurz("briefing")],
  ["pruefungs_drill", formatKurz("pruefungs_drill")],
];

function passtSuche(folge: PodcastFolge, query: string): boolean {
  if (!query) return true;
  if (folge.titel.toLowerCase().includes(query)) return true;
  if (folge.quellen.some((q) => q.toLowerCase().includes(query))) return true;
  return folge.kapitel.some((k) => k.titel.toLowerCase().includes(query));
}

function revokeBlobUrl(url: string | null): void {
  if (url?.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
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
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("alle");
  const [suche, setSuche] = useState("");
  const sucheRef = useRef<HTMLInputElement>(null);
  const aktivRef = useRef(true);
  const ladeSeqRef = useRef(0);
  const oeffneSeqRef = useRef(0);
  const ladeTimerRef = useRef<number | null>(null);
  const verbrauchtStartSlugRef = useRef<string | null>(null);

  useEffect(() => {
    setFormatFilter("alle");
    setSuche("");
  }, [fachId]);

  const laden = useCallback(async () => {
    const seq = ++ladeSeqRef.current;
    setLaedt(true);
    setFehler(null);
    if (ladeTimerRef.current !== null) window.clearTimeout(ladeTimerRef.current);
    const timer = window.setTimeout(() => {
      if (aktivRef.current && ladeSeqRef.current === seq) setZeigeLaden(true);
    }, 200);
    ladeTimerRef.current = timer;
    try {
      const liste = await podcastFolgenListe(fachId);
      if (!aktivRef.current || ladeSeqRef.current !== seq) return;
      setFolgen(liste);
      const startKey = startSlug ? `${fachId}:${startSlug}` : null;
      if (startKey && verbrauchtStartSlugRef.current !== startKey) {
        // Consume each (fachId, startSlug) once so later reloads stay in list/generator view.
        verbrauchtStartSlugRef.current = startKey;
        const ziel = liste.find((f) => f.slug === startSlug);
        if (ziel) {
          const pfad = await podcastAudioPfad(fachId, ziel.slug).catch(() => null);
          const url = pfad ? convertFileSrc(pfad) : null;
          if (!aktivRef.current || ladeSeqRef.current !== seq) {
            revokeBlobUrl(url);
            return;
          }
          setOffeneFolge(ziel);
          setOffeneUrl(url);
          setModus("player");
        }
      } else if (!startKey) {
        verbrauchtStartSlugRef.current = null;
      }
    } catch (e) {
      if (aktivRef.current && ladeSeqRef.current === seq) {
        setFehler(e instanceof Error ? e.message : String(e));
      }
    } finally {
      window.clearTimeout(timer);
      if (ladeTimerRef.current === timer) ladeTimerRef.current = null;
      if (aktivRef.current && ladeSeqRef.current === seq) {
        setLaedt(false);
        setZeigeLaden(false);
      }
    }
  }, [fachId, startSlug]);

  useEffect(() => {
    let abgebrochen = false;
    aktivRef.current = true;
    void laden();
    void podcastJobStand().then(
      (s) => {
        if (!abgebrochen && aktivRef.current && s && s.fach === fachId && s.status === "laeuft") {
          setJob(s);
        }
      },
      () => {},
    );
    return () => {
      abgebrochen = true;
      aktivRef.current = false;
      ladeSeqRef.current++;
      oeffneSeqRef.current++;
      if (ladeTimerRef.current !== null) {
        window.clearTimeout(ladeTimerRef.current);
        ladeTimerRef.current = null;
      }
    };
  }, [fachId, laden]);

  useEffect(() => {
    if (!job || job.status !== "laeuft") return;
    let abgebrochen = false;
    const timer = window.setInterval(() => {
      void podcastJobStand().then(
        (s) => {
          if (abgebrochen || !aktivRef.current) return;
          setJob(s && s.fach === fachId ? s : null);
          if (s && s.fach === fachId && s.status === "fertig") void laden();
        },
        () => {},
      );
    }, 800);
    return () => {
      abgebrochen = true;
      window.clearInterval(timer);
    };
  }, [job, fachId, laden]);

  const folgeOeffnen = async (folge: PodcastFolge, autoPlay = false, neuLaden = false) => {
    const seq = ++oeffneSeqRef.current;
    let ziel = folge;
    if (neuLaden) {
      try {
        ziel = await podcastFolgeLaden(fachId, folge.slug);
      } catch (e) {
        if (aktivRef.current && oeffneSeqRef.current === seq) {
          setFehler(e instanceof Error ? e.message : String(e));
          setModus("liste");
        }
        return;
      }
      if (!aktivRef.current || oeffneSeqRef.current !== seq) return;
    }
    const pfad = await podcastAudioPfad(fachId, ziel.slug).catch(() => null);
    const url = pfad ? convertFileSrc(pfad) : null;
    if (!aktivRef.current || oeffneSeqRef.current !== seq) {
      revokeBlobUrl(url);
      return;
    }
    if (autoPlay && url) {
      await podcastPlayer.oeffnen(fachId, ziel, url, true);
      if (!aktivRef.current || oeffneSeqRef.current !== seq) return;
    }
    setOffeneFolge(ziel);
    setOffeneUrl(url);
    setModus("player");
  };

  const loeschen = async (slug: string) => {
    try {
      await podcastLoeschen(fachId, slug);
      if (!aktivRef.current) return;
      setSicherLoeschen(null);
      if (podcastPlayer.zustand().folge?.slug === slug) podcastPlayer.schliessen();
      await laden();
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  if (modus === "generator") {
    return (
      <PodcastGenerator
        fachId={fachId}
        fachTitel={fachTitel}
        onAbbrechen={() => {
          oeffneSeqRef.current++;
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
          oeffneSeqRef.current++;
          setModus("liste");
          void laden();
        }}
        onAktualisiert={(neu) => setOffeneFolge(neu)}
      />
    );
  }

  const suchQuery = suche.trim().toLowerCase();
  const suchTreffer = suchQuery ? folgen.filter((f) => passtSuche(f, suchQuery)) : folgen;
  const formatZaehler: Record<FormatFilter, number> = {
    alle: suchTreffer.length,
    gespraech: 0,
    briefing: 0,
    pruefungs_drill: 0,
  };
  for (const f of suchTreffer) formatZaehler[f.format]++;
  const gefilterteFolgen =
    formatFilter === "alle" ? suchTreffer : suchTreffer.filter((f) => f.format === formatFilter);
  const filterZuruecksetzen = () => {
    setFormatFilter("alle");
    setSuche("");
  };
  const leerFilterText = (() => {
    const begriff = suche.trim();
    if (begriff && formatFilter !== "alle") {
      return `Keine Episoden für „${begriff}“ im Format ${formatKurz(formatFilter)}.`;
    }
    if (begriff) return `Keine Episoden für „${begriff}“.`;
    if (formatFilter !== "alle") return `Keine Episoden für das Format ${formatKurz(formatFilter)}.`;
    return "Keine Episoden für diese Auswahl.";
  })();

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
        <>
          <div className="podcast-filter" data-testid="podcast-filter">
            <div
              className="auswahl podcast-filter-wahl"
              role="group"
              aria-label="Format filtern"
            >
              {FORMAT_FILTER.map(([wert, wort]) => (
                <button
                  key={wert}
                  type="button"
                  aria-pressed={formatFilter === wert}
                  data-testid={`podcast-filter-${wert}`}
                  onClick={() => setFormatFilter(wert)}
                >
                  <span>{wort}</span>
                  <span className="podcast-filter-zahl">{formatZaehler[wert]}</span>
                </button>
              ))}
            </div>
            <div className="podcast-suche-feld">
              <input
                ref={sucheRef}
                type="search"
                className="podcast-suche"
                data-testid="podcast-suche"
                aria-label="Podcasts nach Titel oder Thema durchsuchen"
                placeholder="Titel oder Thema suchen …"
                value={suche}
                onChange={(ev) => setSuche(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Escape" && suche) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    ev.nativeEvent.stopPropagation();
                    setSuche("");
                  }
                }}
              />
              {suche && (
                <button
                  type="button"
                  className="podcast-suche-leeren"
                  data-testid="podcast-suche-leeren"
                  aria-label="Suche leeren"
                  onClick={() => {
                    setSuche("");
                    sucheRef.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {gefilterteFolgen.length === 0 ? (
            <div className="podcast-leer" data-testid="podcast-filter-leer">
              <p>{leerFilterText}</p>
              <div className="podcast-aktionen">
                <button
                  type="button"
                  data-testid="podcast-filter-reset"
                  onClick={filterZuruecksetzen}
                >
                  Filter zurücksetzen
                </button>
              </div>
            </div>
          ) : (
            <ul className="podcast-liste">
              {gefilterteFolgen.map((f) => {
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
        </>
      )}
    </section>
  );
}
