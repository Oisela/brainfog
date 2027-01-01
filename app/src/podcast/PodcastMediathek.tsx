import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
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

function formatFilterFuer(sprache: AppSprache): readonly [FormatFilter, string][] {
  return [
    ["alle", uebersetze(sprache, "Alle", "All")],
    ["gespraech", formatKurz("gespraech", sprache)],
    ["briefing", formatKurz("briefing", sprache)],
    ["pruefungs_drill", formatKurz("pruefungs_drill", sprache)],
  ];
}

function passtSuche(folge: PodcastFolge, query: string): boolean {
  if (!query) return true;
  if (enthaelt(normalisiere(folge.titel), query)) return true;
  if (folge.quellen.some((q) => enthaelt(normalisiere(q), query))) return true;
  return folge.kapitel.some((k) => enthaelt(normalisiere(k.titel), query));
}

function revokeBlobUrl(url: string | null): void {
  if (url?.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function PodcastMediathek({ fachId, fachTitel, startSlug = null }: Props) {
  const [sprache] = useAppSprache();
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

  const suchQuery = normalisiere(suche.trim());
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
    // The reset button disappears once the list is shown again.
    sucheRef.current?.focus();
  };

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
            {uebersetze(sprache, "Neuer Podcast", "New podcast")}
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
              {uebersetze(sprache, "Abbrechen", "Cancel")}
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
          <p>
            {uebersetze(
              sprache,
              `Die Podcast-Folgen konnten nicht geladen werden: ${fehler}`,
              `Could not load podcast episodes: ${fehler}`,
            )}
          </p>
          <div className="podcast-aktionen">
            <button type="button" onClick={() => void laden()}>
              {uebersetze(sprache, "Erneut versuchen", "Try again")}
            </button>
          </div>
        </div>
      )}

      {laedt && zeigeLaden && !fehler && (
        <p className="gedaempft" role="status">
          {uebersetze(sprache, "Podcast-Folgen werden geladen …", "Loading podcast episodes …")}
        </p>
      )}

      {!laedt && !fehler && folgen.length === 0 && (
        <div className="podcast-leer">
          <p>
            {uebersetze(
              sprache,
              "Noch keine Podcast-Folgen in diesem Fach.",
              "No podcast episodes in this subject yet.",
            )}
          </p>
          <p className="gedaempft">
            {uebersetze(
              sprache,
              "Verwandle Themen, Notizen oder Skript-Abschnitte in ein Gespräch, Briefing oder Prüfungs-Drill.",
              "Turn topics, notes, or lecture sections into a conversation, briefing, or exam drill.",
            )}
          </p>
          <div className="podcast-aktionen">
            <button type="button" className="primaer" onClick={() => setModus("generator")}>
              {uebersetze(sprache, "Neuer Podcast", "New podcast")}
            </button>
          </div>
        </div>
      )}

      {!laedt && !fehler && folgen.length > 0 && (
        <>
          <FilterLeiste
            name="podcast"
            optionen={formatFilterFuer(sprache).map(([wert, label]) => ({
              wert,
              label,
              anzahl: formatZaehler[wert],
            }))}
            wahl={formatFilter}
            onWahl={setFormatFilter}
            wahlLabel={uebersetze(sprache, "Format filtern", "Filter format")}
            suche={suche}
            onSuche={setSuche}
            sucheLabel={uebersetze(
              sprache,
              "Podcasts nach Titel oder Thema durchsuchen",
              "Search podcasts by title or topic",
            )}
            platzhalter={uebersetze(sprache, "Titel oder Thema suchen …", "Search title or topic …")}
            sucheRef={sucheRef}
          />

          {gefilterteFolgen.length === 0 ? (
            <FilterLeerZustand
              name="podcast"
              was={uebersetze(sprache, "Episoden", "episodes")}
              suche={suche}
              filter={formatFilter === "alle" ? undefined : formatKurz(formatFilter, sprache)}
              onZuruecksetzen={filterZuruecksetzen}
            />
          ) : (
            <ul className="podcast-liste">
              {gefilterteFolgen.map((f) => {
                const prozent = fortschrittProzent(f.gehoert_s, f.dauer_s);
                return (
                  <li key={f.slug} className="podcast-zeile">
                    <div className="podcast-zeile-info">
                      <span className="podcast-zeile-titel">{f.titel}</span>
                      <div className="podcast-meta">
                        <span className="podcast-badge">{formatKurz(f.format, sprache)}</span>
                        <span>{formatiereZeit(f.dauer_s)}</span>
                        <span>
                          {uebersetze(sprache, `gehört ${prozent} %`, `played ${prozent}%`)}
                        </span>
                        <span>
                          {f.audio_datei
                            ? uebersetze(sprache, "Audio bereit", "Audio ready")
                            : uebersetze(sprache, "Nur Skript", "Script only")}
                        </span>
                      </div>
                    </div>
                    <div className="podcast-aktionen">
                      <button
                        type="button"
                        onClick={() => void folgeOeffnen(f, Boolean(f.audio_datei))}
                      >
                        {f.audio_datei
                          ? uebersetze(sprache, "Abspielen", "Play")
                          : uebersetze(sprache, "Öffnen", "Open")}
                      </button>
                      {sicherLoeschen === f.slug ? (
                        <>
                          <button
                            type="button"
                            className="gefahr"
                            onClick={() => void loeschen(f.slug)}
                          >
                            {uebersetze(sprache, "Wirklich löschen", "Really delete")}
                          </button>
                          <button type="button" onClick={() => setSicherLoeschen(null)}>
                            {uebersetze(sprache, "Abbrechen", "Cancel")}
                          </button>
                        </>
                      ) : (
                        <button type="button" onClick={() => setSicherLoeschen(f.slug)}>
                          {uebersetze(sprache, "Löschen", "Delete")}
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
