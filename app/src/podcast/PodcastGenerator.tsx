import { useCallback, useEffect, useRef, useState } from "react";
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

const FORMATE: readonly { id: PodcastFormat; kurz: string }[] = [
  { id: "gespraech", kurz: "Moderator fragt nach, Erklärer antwortet." },
  { id: "briefing", kurz: "Kompakte Zusammenfassung mit einer Stimme." },
  { id: "pruefungs_drill", kurz: "Frage, 7 s echte Denkpause, knappe Antwort." },
];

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
    <section className="podcast-ansicht" data-testid="podcast-generator" aria-label="Neuer Podcast">
      <div className="podcast-kopf">
        <h2>{entwurf ? `Skript-Vorschau · ${entwurf.titel}` : `Neuer Podcast · ${fachTitel}`}</h2>
        <div className="podcast-aktionen">
          {entwurf && !laeuft && (
            <button type="button" onClick={() => setEntwurf(null)}>
              Zurück zu Stufe 1
            </button>
          )}
          <button type="button" onClick={onAbbrechen}>
            Schließen
          </button>
        </div>
      </div>

      {fehler && (
        <div className="podcast-fehler" role="alert">
          <p>{fehler}</p>
          {istSchluesselOderBudgetFehler(fehler) && (
            <p>
              <a className="verweis" href="#einstellungen/verbindungen">
                Einstellungen › Verbindungen &amp; MCP öffnen
              </a>{" "}
              (dein Skript bleibt hier lesbar).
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
            <span className="podcast-label">Folgentitel (optional)</span>
            <input
              type="text"
              className="podcast-eingabe"
              value={titel}
              onChange={(e) => setTitel(e.target.value)}
              placeholder="z. B. Beugung kompakt"
            />
          </label>

          <div className="podcast-feld">
            <span className="podcast-label">Quellen aus {fachTitel}</span>
            {quellen.length === 0 ? (
              <p className="gedaempft">Keine Themen oder Notizen gefunden — du kannst direkt starten und das Skript selbst bearbeiten.</p>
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
            <span className="podcast-label">Format</span>
            <div className="podcast-grid">
              {FORMATE.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="podcast-format-karte"
                  aria-pressed={format === f.id}
                  onClick={() => setFormat(f.id)}
                >
                  <strong>{formatLabel(f.id)}</strong>
                  <span className="gedaempft">{f.kurz}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="podcast-grid">
            <label className="podcast-feld">
              <span className="podcast-label">Länge</span>
              <select
                className="podcast-select"
                value={laenge}
                onChange={(e) => setLaenge(e.target.value as PodcastLaenge)}
              >
                <option value="kurz">Kurz (~5 min)</option>
                <option value="mittel">Mittel (~12 min)</option>
                <option value="lang">Lang (~25 min)</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">Tiefe</span>
              <select
                className="podcast-select"
                value={tiefe}
                onChange={(e) => setTiefe(e.target.value as PodcastTiefe)}
              >
                <option value="ueberblick">Überblick</option>
                <option value="pruefungsniveau">Prüfungsniveau</option>
                <option value="fokus_luecken">Fokus auf Lücken</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">Sprache</span>
              <select
                className="podcast-select"
                value={sprache}
                onChange={(e) => setSprache(e.target.value)}
              >
                <option value="de">Deutsch</option>
                <option value="en">Englisch</option>
              </select>
            </label>

            <label className="podcast-feld">
              <span className="podcast-label">Stimmen-Anbieter</span>
              <select
                className="podcast-select"
                value={anbieter}
                onChange={(e) => {
                  vorschauSchmutzigRef.current = true;
                  setAnbieter(e.target.value as PodcastAnbieter);
                }}
              >
                <option value="gemini_tts">{anbieterLabel("gemini_tts")}</option>
                <option value="eleven_labs">{anbieterLabel("eleven_labs")}</option>
              </select>
            </label>
          </div>

          <label className="podcast-feld">
            <span className="podcast-label">Wunsch-Hinweis (optional)</span>
            <input
              type="text"
              className="podcast-eingabe"
              value={wunsch}
              onChange={(e) => setWunsch(e.target.value)}
              placeholder="z. B. besonders anschaulich erklären"
            />
          </label>

          <div className="podcast-aktionen">
            <button
              type="button"
              className="primaer"
              disabled={laedtSkript}
              onClick={() => void skriptErstellen()}
            >
              {laedtSkript ? "Skript wird geschrieben …" : "Skript erstellen"}
            </button>
          </div>
        </div>
      ) : (
        <div className="podcast-formular">
          {vorschau && (
            <div className="podcast-vorschau-box" data-testid="podcast-kosten-vorschau">
              <div className="podcast-meta">
                <span>{vorschau.zeichen} Zeichen</span>
                {vorschau.stille_s > 0 && <span>{Math.round(vorschau.stille_s)} s Denkpause (0 $)</span>}
                <span>ca. {formatiereZeit(vorschau.dauer_s)}</span>
                <strong>ca. {formatiereKosten(vorschau.kosten_usd)}</strong>
              </div>
              <select
                className="podcast-select"
                aria-label="TTS-Anbieter"
                value={anbieter}
                disabled={laeuft}
                onChange={(e) => {
                  vorschauSchmutzigRef.current = true;
                  setAnbieter(e.target.value as PodcastAnbieter);
                }}
              >
                <option value="gemini_tts">{anbieterLabel("gemini_tts")}</option>
                <option value="eleven_labs">{anbieterLabel("eleven_labs")}</option>
              </select>
            </div>
          )}

          {job && laeuft && (
            <div className="podcast-job" role="status">
              <div className="podcast-job-zeile">
                <span>{job.meldung}</span>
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

          {entwurf.kapitel.map((kap, ki) => (
            <div key={ki} className="podcast-kapitel-box">
              <strong>
                Kapitel {ki + 1}: {kap.titel}
              </strong>
              {kap.turns.map((t, ti) => (
                <div key={ti} className="podcast-turn-edit">
                  <div className="podcast-meta">
                    <span>{t.sprecher}</span>
                    {t.pause_nach_s && t.pause_nach_s > 0 && (
                      <span className="podcast-badge">{Math.round(t.pause_nach_s)} s Pause danach</span>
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
              Audio jetzt erzeugen
            </button>
            {laeuft && (
              <button type="button" onClick={() => void podcastJobAbbrechen()}>
                Abbrechen
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
