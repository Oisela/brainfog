import { useCallback, useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import {
  podcastAudioStarten,
  podcastJobAbbrechen,
  podcastJobStand,
  podcastQuellenListe,
  podcastSkriptEntwurf,
  podcastVorschauBerechnen,
} from "./api";
import {
  anbieterLabel,
  formatLabel,
  formatiereKosten,
  formatiereZeit,
  type KostenVorschau,
  type PodcastAnbieter,
  type PodcastFolge,
  type PodcastFormat,
  type PodcastJobStand,
  type PodcastLaenge,
  type PodcastQuelle,
  type PodcastTiefe,
} from "./typen";
import "./podcast.css";

interface Props {
  fachId: string;
  fachTitel: string;
  onAbbrechen: () => void;
  onFertig: (folge: PodcastFolge) => void;
}

function formateFuer(sprache: AppSprache): readonly { id: PodcastFormat; kurz: string }[] {
  return [
    {
      id: "gespraech",
      kurz: uebersetze(sprache, "Moderator fragt nach, Erklärer antwortet.", "Host asks questions, explainer answers."),
    },
    {
      id: "briefing",
      kurz: uebersetze(sprache, "Kompakte Zusammenfassung mit einer Stimme.", "Compact summary with a single voice."),
    },
    {
      id: "pruefungs_drill",
      kurz: uebersetze(sprache, "Frage, 7 s echte Denkpause, knappe Antwort.", "Question, 7 s thinking pause, concise answer."),
    },
  ];
}

function istSchluesselOderBudgetFehler(text: string): boolean {
  const klein = text.toLowerCase();
  return (
    klein.includes("schlüssel") ||
    klein.includes("key") ||
    klein.includes("budget") ||
    klein.includes("grenze") ||
    klein.includes("elevenlabs") ||
    klein.includes("gemini")
  );
}

export function PodcastGenerator({ fachId, fachTitel, onAbbrechen, onFertig }: Props) {
  const [appSprache] = useAppSprache();
  const [quellen, setQuellen] = useState<PodcastQuelle[]>([]);
  const [auswahl, setAuswahl] = useState<string[]>([]);
  const [titel, setTitel] = useState("");
  const [format, setFormat] = useState<PodcastFormat>("gespraech");
  const [laenge, setLaenge] = useState<PodcastLaenge>("kurz");
  const [tiefe, setTiefe] = useState<PodcastTiefe>("ueberblick");
  const [sprache, setSprache] = useState("de");
  const [anbieter, setAnbieter] = useState<PodcastAnbieter>("gemini_tts");
  const [wunsch, setWunsch] = useState("");

  const [entwurf, setEntwurf] = useState<PodcastFolge | null>(null);
  const [vorschau, setVorschau] = useState<KostenVorschau | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedtSkript, setLaedtSkript] = useState(false);
  const [job, setJob] = useState<PodcastJobStand | null>(null);
  const aktivRef = useRef(true);
  const skriptSeqRef = useRef(0);
  const fertigGemeldetRef = useRef<string | null>(null);
  const vorschauSchmutzigRef = useRef(false);

  useEffect(() => {
    let abgebrochen = false;
    aktivRef.current = true;
    setLaedtSkript(false);
    setFehler(null);
    void podcastQuellenListe(fachId).then(
      (liste) => {
        if (abgebrochen || !aktivRef.current) return;
        setQuellen(liste);
        if (liste.length > 0) setAuswahl([liste[0].id]);
      },
      () => {
        if (!abgebrochen && aktivRef.current) setQuellen([]);
      },
    );
    return () => {
      abgebrochen = true;
      aktivRef.current = false;
      skriptSeqRef.current++;
    };
  }, [fachId]);

  const aktualisiereJob = useCallback(() => {
    void podcastJobStand().then(
      (stand) => {
        if (!aktivRef.current || !stand || !entwurf || stand.slug !== entwurf.slug) return;
        setJob(stand);
        if (stand.status === "fertig" && fertigGemeldetRef.current !== entwurf.slug) {
          fertigGemeldetRef.current = entwurf.slug;
          onFertig(entwurf);
        } else if (stand.status === "fehler" && stand.fehler) {
          setFehler(stand.fehler);
        }
      },
      () => {},
    );
  }, [entwurf, onFertig]);

  useEffect(() => {
    if (!entwurf || !vorschauSchmutzigRef.current) return;
    let veraltet = false;
    const timer = window.setTimeout(() => {
      void podcastVorschauBerechnen(entwurf.kapitel, anbieter).then(
        (neu) => {
          if (aktivRef.current && !veraltet) setVorschau(neu);
        },
        () => {},
      );
    }, 150);
    return () => {
      veraltet = true;
      window.clearTimeout(timer);
    };
  }, [entwurf, anbieter]);

  useEffect(() => {
    if (!job || job.status !== "laeuft") return;
    const timer = window.setInterval(aktualisiereJob, 600);
    return () => window.clearInterval(timer);
  }, [job, aktualisiereJob]);

  const quelleUmschalten = (id: string) => {
    setAuswahl((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const skriptErstellen = async () => {
    const seq = ++skriptSeqRef.current;
    setFehler(null);
    setHinweis(null);
    setLaedtSkript(true);
    try {
      const ergebnis = await podcastSkriptEntwurf({
        fach: fachId,
        titel: titel.trim() || null,
        quellen: auswahl,
        format,
        laenge,
        tiefe,
        sprache,
        anbieter,
        wunsch: wunsch.trim() || null,
      });
      if (!aktivRef.current || skriptSeqRef.current !== seq) return;
      vorschauSchmutzigRef.current = false;
      fertigGemeldetRef.current = null;
      setEntwurf(ergebnis.folge);
      setVorschau(ergebnis.vorschau);
      setHinweis(ergebnis.hinweis ?? null);
    } catch (e) {
      if (aktivRef.current && skriptSeqRef.current === seq) {
        setFehler(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (aktivRef.current && skriptSeqRef.current === seq) setLaedtSkript(false);
    }
  };

  const audioErzeugen = async () => {
    if (!entwurf) return;
    setFehler(null);
    try {
      const aktuellerStand = await podcastAudioStarten(fachId, { ...entwurf, anbieter });
      if (aktivRef.current) setJob(aktuellerStand);
    } catch (e) {
      if (aktivRef.current) setFehler(e instanceof Error ? e.message : String(e));
    }
  };

  const turnTextAendern = (kapIdx: number, turnIdx: number, text: string) => {
    vorschauSchmutzigRef.current = true;
    setEntwurf((prev) => {
      if (!prev) return prev;
      const kapitel = prev.kapitel.map((k, ki) =>
        ki !== kapIdx
          ? k
          : {
              ...k,
              turns: k.turns.map((t, ti) => (ti !== turnIdx ? t : { ...t, text })),
            },
      );
      return { ...prev, kapitel };
    });
  };

  const laeuft = job?.status === "laeuft";

  return (
    <section
      className="podcast-ansicht"
      data-testid="podcast-generator"
      aria-label={uebersetze(appSprache, "Neuer Podcast", "New podcast")}
    >
      <div className="podcast-kopf">
        <h2>
          {entwurf
            ? `${uebersetze(appSprache, "Skript-Vorschau", "Script preview")} · ${entwurf.titel}`
            : `${uebersetze(appSprache, "Neuer Podcast", "New podcast")} · ${fachTitel}`}
        </h2>
        <div className="podcast-aktionen">
          {entwurf && !laeuft && (
            <button type="button" onClick={() => setEntwurf(null)}>
              {uebersetze(appSprache, "Zurück zu Stufe 1", "Back to step 1")}
            </button>
          )}
          <button type="button" onClick={onAbbrechen}>
            {uebersetze(appSprache, "Schließen", "Close")}
          </button>
        </div>
      </div>

      {fehler && (
        <div className="podcast-fehler" role="alert">
          <p>{fehler}</p>
          {istSchluesselOderBudgetFehler(fehler) && (
            <p>
              <a className="verweis" href="#einstellungen/verbindungen">
                {uebersetze(
                  appSprache,
                  "Einstellungen › Verbindungen & MCP öffnen",
                  "Open Settings › Connections & MCP",
                )}
              </a>{" "}
              {uebersetze(
                appSprache,
                "(dein Skript bleibt hier lesbar).",
                "(your script stays readable here).",
              )}
            </p>
          )}
        </div>
      )}

      {hinweis && (
        <div className="podcast-hinweis" role="status">
          <p>{hinweis}</p>
        </div>
      )}

      {!entwurf ? (
        <div className="podcast-formular">
          <label className="podcast-feld">
            <span className="podcast-label">
              {uebersetze(appSprache, "Folgentitel (optional)", "Episode title (optional)")}
            </span>
            <input
              type="text"
              className="podcast-eingabe"
              value={titel}
              onChange={(e) => setTitel(e.target.value)}
              placeholder={uebersetze(appSprache, "z. B. Beugung kompakt", "e.g. Diffraction in brief")}
            />
          </label>

          <div className="podcast-feld">
            <span className="podcast-label">
              {uebersetze(appSprache, `Quellen aus ${fachTitel}`, `Sources from ${fachTitel}`)}
            </span>
            {quellen.length === 0 ? (
              <p className="gedaempft">
                {uebersetze(
                  appSprache,
                  "Keine Themen oder Notizen gefunden — du kannst direkt starten und das Skript selbst bearbeiten.",
                  "No topics or notes found — you can start right away and edit the script yourself.",
                )}
              </p>
            ) : (
              <div className="podcast-quellen-liste">
                {quellen.map((q) => (
                  <label key={q.id} className="podcast-quelle-zeile">
                    <input
                      type="checkbox"
                      checked={auswahl.includes(q.id)}
                      onChange={() => quelleUmschalten(q.id)}
                    />
                    <span>{q.titel}</span>
                    <span className="podcast-badge">{q.art}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="podcast-feld">
            <span className="podcast-label">{uebersetze(appSprache, "Format", "Format")}</span>
            <div className="podcast-grid">
              {formateFuer(appSprache).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="podcast-format-karte"
                  aria-pressed={format === f.id}
                  onClick={() => setFormat(f.id)}
                >
                  <strong>{formatLabel(f.id, appSprache)}</strong>
                  <span className="gedaempft">{f.kurz}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="podcast-grid">
            <label className="podcast-feld">
              <span className="podcast-label">{uebersetze(appSprache, "Länge", "Length")}</span>
              <select
                className="podcast-select"
                value={laenge}
                onChange={(e) => setLaenge(e.target.value as PodcastLaenge)}
              >
                <option value="kurz">{uebersetze(appSprache, "Kurz (~5 min)", "Short (~5 min)")}</option>
                <option value="mittel">{uebersetze(appSprache, "Mittel (~12 min)", "Medium (~12 min)")}</option>
                <option value="lang">{uebersetze(appSprache, "Lang (~25 min)", "Long (~25 min)")}</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">{uebersetze(appSprache, "Tiefe", "Depth")}</span>
              <select
                className="podcast-select"
                value={tiefe}
                onChange={(e) => setTiefe(e.target.value as PodcastTiefe)}
              >
                <option value="ueberblick">{uebersetze(appSprache, "Überblick", "Overview")}</option>
                <option value="pruefungsniveau">{uebersetze(appSprache, "Prüfungsniveau", "Exam level")}</option>
                <option value="fokus_luecken">{uebersetze(appSprache, "Fokus auf Lücken", "Focus on gaps")}</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">{uebersetze(appSprache, "Sprache", "Language")}</span>
              <select
                className="podcast-select"
                value={sprache}
                onChange={(e) => setSprache(e.target.value)}
              >
                <option value="de">{uebersetze(appSprache, "Deutsch", "German")}</option>
                <option value="en">{uebersetze(appSprache, "Englisch", "English")}</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">
                {uebersetze(appSprache, "Stimmen-Anbieter", "Voice provider")}
              </span>
              <select
                className="podcast-select"
                value={anbieter}
                onChange={(e) => {
                  vorschauSchmutzigRef.current = true;
                  setAnbieter(e.target.value as PodcastAnbieter);
                }}
              >
                <option value="gemini_tts">{anbieterLabel("gemini_tts", appSprache)}</option>
                <option value="eleven_labs">{anbieterLabel("eleven_labs", appSprache)}</option>
              </select>
            </label>
          </div>

          <label className="podcast-feld">
            <span className="podcast-label">
              {uebersetze(appSprache, "Wunsch-Hinweis (optional)", "Custom prompt (optional)")}
            </span>
            <input
              type="text"
              className="podcast-eingabe"
              value={wunsch}
              onChange={(e) => setWunsch(e.target.value)}
              placeholder={uebersetze(
                appSprache,
                "z. B. besonders anschaulich erklären",
                "e.g. explain with concrete examples",
              )}
            />
          </label>

          <div className="podcast-aktionen">
            <button
              type="button"
              className="primaer"
              disabled={laedtSkript}
              onClick={() => void skriptErstellen()}
            >
              {laedtSkript
                ? uebersetze(appSprache, "Skript wird geschrieben …", "Writing script …")
                : uebersetze(appSprache, "Skript erstellen", "Create script")}
            </button>
          </div>
        </div>
      ) : (
        <div className="podcast-formular">
          {vorschau && (
            <div className="podcast-vorschau-box" data-testid="podcast-kosten-vorschau">
              <div className="podcast-meta">
                <span>
                  {vorschau.zeichen} {uebersetze(appSprache, "Zeichen", "characters")}
                </span>
                {vorschau.stille_s > 0 && (
                  <span>
                    {Math.round(vorschau.stille_s)}{" "}
                    {uebersetze(appSprache, "s Denkpause (0 $)", "s thinking pause ($0)")}
                  </span>
                )}
                <span>
                  {uebersetze(appSprache, "ca.", "approx.")} {formatiereZeit(vorschau.dauer_s)}
                </span>
                <strong>
                  {uebersetze(appSprache, "ca.", "approx.")}{" "}
                  {formatiereKosten(vorschau.kosten_usd, appSprache)}
                </strong>
              </div>
              <select
                className="podcast-select"
                aria-label={uebersetze(appSprache, "TTS-Anbieter", "TTS provider")}
                value={anbieter}
                disabled={laeuft}
                onChange={(e) => {
                  vorschauSchmutzigRef.current = true;
                  setAnbieter(e.target.value as PodcastAnbieter);
                }}
              >
                <option value="gemini_tts">{anbieterLabel("gemini_tts", appSprache)}</option>
                <option value="eleven_labs">{anbieterLabel("eleven_labs", appSprache)}</option>
              </select>
            </div>
          )}

          {job && laeuft && (
            <div className="podcast-job" role="status">
              <div className="podcast-job-zeile">
                <span>{job.meldung}</span>
                <button type="button" onClick={() => void podcastJobAbbrechen()}>
                  {uebersetze(appSprache, "Abbrechen", "Cancel")}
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

          {entwurf.kapitel.map((kap, ki) => (
            <div key={ki} className="podcast-kapitel-box">
              <strong>
                {uebersetze(appSprache, "Kapitel", "Chapter")} {ki + 1}: {kap.titel}
              </strong>
              {kap.turns.map((t, ti) => (
                <div key={ti} className="podcast-turn-edit">
                  <div className="podcast-meta">
                    <span>{t.sprecher}</span>
                    {t.pause_nach_s && t.pause_nach_s > 0 && (
                      <span className="podcast-badge">
                        {Math.round(t.pause_nach_s)}{" "}
                        {uebersetze(appSprache, "s Pause danach", "s pause after")}
                      </span>
                    )}
                  </div>
                  <textarea
                    className="podcast-textarea"
                    aria-label={`${kap.titel} – ${t.sprecher}`}
                    value={t.text}
                    disabled={laeuft}
                    onChange={(e) => turnTextAendern(ki, ti, e.target.value)}
                  />
                </div>
              ))}
            </div>
          ))}

          <div className="podcast-aktionen">
            <button
              type="button"
              className="primaer"
              disabled={laeuft}
              onClick={() => void audioErzeugen()}
            >
              {uebersetze(appSprache, "Audio jetzt erzeugen", "Generate audio now")}
            </button>
            {laeuft && (
              <button type="button" onClick={() => void podcastJobAbbrechen()}>
                {uebersetze(appSprache, "Abbrechen", "Cancel")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
