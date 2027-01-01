import { useCallback, useEffect, useState } from "react";
import { Schalter } from "../design/Schalter";
import { hashFuer } from "../einstellungen/seiten";
import {
  muendlichProtokolle,
  muendlichStarten,
  useVerzoegertesLaden,
  type MuendlichEingabe,
  type MuendlichKonfig,
  type MuendlichProtokoll,
  type PrueferStil,
} from "./api";
import { appLocale, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

function stileOptionen(sprache: AppSprache): { wert: PrueferStil; text: string }[] {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return [
    { wert: "wohlwollend", text: tr("Wohlwollend", "Supportive") },
    { wert: "nachbohrend", text: tr("Nachbohrend", "Probing") },
    { wert: "streng", text: tr("Streng", "Strict") },
  ];
}

/**
 * Configuration view for an oral exam (Feynman examiner mode) and list of past
 * oral-exam protocols. Covers Leer, Laden (> 200 ms), Fehler (missing AI /
 * microphone off) and Gefüllt states.
 */
export function MuendlichStart({
  fachId,
  fachTitel,
  themen,
  initialStil,
  initialDauerMin,
  initialThemen,
  kiBereit,
  onGestartet,
  onProtokollOeffnen,
  onVerbindungenOeffnen,
}: {
  fachId: string;
  fachTitel: string;
  themen: string[];
  initialStil?: PrueferStil;
  initialDauerMin?: number | null;
  initialThemen?: string[];
  kiBereit: boolean;
  onGestartet: (daten: { sitzungId: string; konfig: MuendlichKonfig }) => void;
  onProtokollOeffnen: (protokoll: MuendlichProtokoll) => void;
  onVerbindungenOeffnen?: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const stile = stileOptionen(sprache);
  const alleThemen = Array.from(new Set([...themen, ...(initialThemen ?? [])]));
  const [gewaehlteThemen, setGewaehlteThemen] = useState<string[]>(() => initialThemen ?? []);
  const [dauer, setDauer] = useState(() =>
    initialDauerMin === undefined ? "20" : initialDauerMin === null ? "" : String(initialDauerMin),
  );
  const [stil, setStil] = useState<PrueferStil>(initialStil ?? "nachbohrend");
  // Live voice capture is not wired yet; default to typing to avoid a dead end.
  const [eingabe, setEingabe] = useState<MuendlichEingabe>("tippen");
  const [mitWhiteboard, setMitWhiteboard] = useState(false);
  const [blindesLos, setBlindesLos] = useState(false);
  const [startet, setStartet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const [protokolle, setProtokolle] = useState<MuendlichProtokoll[] | null>(null);
  const [laedt, setLaedt] = useState(true);
  const [protokollFehler, setProtokollFehler] = useState<string | null>(null);
  const zeigeLaden = useVerzoegertesLaden(laedt);

  const ladeProtokolle = useCallback(() => {
    setLaedt(true);
    setProtokollFehler(null);
    muendlichProtokolle(fachId)
      .then((liste) => {
        setProtokolle(liste);
        setLaedt(false);
      })
      .catch((e) => {
        setProtokollFehler(String(e));
        setLaedt(false);
      });
  }, [fachId]);

  useEffect(() => {
    ladeProtokolle();
  }, [ladeProtokolle]);

  async function starten() {
    if (startet) return;
    if (!kiBereit) {
      setFehler(
        tr(
          "Kein KI-Zugang eingerichtet. Öffne die Verbindungen, um eine mündliche Prüfung zu starten.",
          "No AI connection configured. Open Connections to start an oral exam.",
        ),
      );
      return;
    }
    const dauerZahl = dauer.trim() ? Number(dauer) : null;
    if (dauerZahl !== null && (!Number.isFinite(dauerZahl) || dauerZahl < 1)) {
      setFehler(
        tr(
          "Die Dauer muss mindestens 1 Minute betragen oder leer bleiben.",
          "Duration must be at least 1 minute or left empty.",
        ),
      );
      return;
    }
    const konfig: MuendlichKonfig = {
      fach: fachId,
      themen: gewaehlteThemen,
      dauer_min: dauerZahl === null ? null : Math.round(dauerZahl),
      stil,
      eingabe,
      mit_whiteboard: mitWhiteboard,
      blindes_los: blindesLos,
    };
    setStartet(true);
    setFehler(null);
    try {
      const sitzungId = await muendlichStarten(konfig);
      onGestartet({ sitzungId, konfig });
    } catch (e) {
      setFehler(String(e));
    } finally {
      setStartet(false);
    }
  }

  return (
    <div className="stapel" aria-label={tr(`Mündliche Prüfung ${fachTitel}`, `Oral exam ${fachTitel}`)}>
      {!kiBereit && (
        <div className="pruefung-fehler-box" role="alert">
          <span>
            {tr(
              "Kein KI-Zugang aktiv. Für den Feynman-Prüfer wird eine KI-Verbindung benötigt.",
              "No AI connection active. An AI connection is required for the Feynman examiner.",
            )}
          </span>
          <a className="verweis" href={hashFuer("verbindungen")} onClick={onVerbindungenOeffnen}>
            {tr("Zu Verbindungen", "Open connections")}
          </a>
        </div>
      )}

      <div className="pruefung-raster">
        <label className="pruefung-feld">
          <span>{tr("Prüfer-Stil", "Examiner style")}</span>
          <select value={stil} onChange={(e) => setStil(e.target.value as PrueferStil)}>
            {stile.map((s) => (
              <option key={s.wert} value={s.wert}>
                {s.text}
              </option>
            ))}
          </select>
        </label>
        <label className="pruefung-feld">
          <span>{tr("Dauer in Minuten (leer = offen)", "Duration in minutes (empty = open)")}</span>
          <input
            inputMode="numeric"
            value={dauer}
            placeholder="20"
            onChange={(e) => setDauer(e.target.value)}
          />
        </label>
      </div>

      <div className="pruefung-zeile-abstand">
        <span className="klein gedaempft">{tr("Eingabe-Modus", "Input mode")}</span>
        <div className="auswahl" role="group" aria-label={tr("Eingabe-Modus", "Input mode")}>
          <button
            type="button"
            data-testid="muendlich-modus-stimme"
            aria-pressed={eingabe === "stimme"}
            disabled
            onClick={() => setEingabe("stimme")}
          >
            {tr("Stimme (folgt)", "Voice (coming soon)")}
          </button>
          <button
            type="button"
            data-testid="muendlich-modus-tippen"
            aria-pressed={eingabe === "tippen"}
            onClick={() => setEingabe("tippen")}
          >
            {tr("Tippen", "Typing")}
          </button>
        </div>
      </div>

      {alleThemen.length > 0 && (
        <fieldset className="muendlich-themen">
          <legend>{tr("Themen (keines gewählt = ganzes Fach)", "Topics (none selected = full subject)")}</legend>
          {alleThemen.map((thema) => (
            <label key={thema} className="pruefung-zeile klein">
              <input
                type="checkbox"
                checked={gewaehlteThemen.includes(thema)}
                onChange={(e) =>
                  setGewaehlteThemen((liste) =>
                    e.target.checked ? [...liste, thema] : liste.filter((x) => x !== thema),
                  )
                }
              />
              <span>{thema}</span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="pruefung-zeile">
        <Schalter an={mitWhiteboard} onWechsel={setMitWhiteboard}>
          {tr("Whiteboard einbeziehen", "Include whiteboard")}
        </Schalter>
      </div>
      <div className="pruefung-zeile">
        <Schalter an={blindesLos} onWechsel={setBlindesLos}>
          {tr("Blindes Los (Themenname bleibt verborgen)", "Blind draw (topic name stays hidden)")}
        </Schalter>
      </div>

      {fehler && (
        <div className="pruefung-fehler-box" role="alert">
          <span>{fehler}</span>
        </div>
      )}

      <div className="pruefung-zeile">
        <button
          type="button"
          className="primaer"
          data-testid="muendlich-start-btn"
          disabled={startet || !kiBereit}
          onClick={() => void starten()}
        >
          {startet ? tr("Prüfung wird gestartet …", "Starting exam …") : tr("Mündliche Prüfung starten", "Start oral exam")}
        </button>
      </div>

      <section className="stapel" aria-label={tr("Bisherige mündliche Prüfungen", "Past oral exams")}>
        <strong>{tr("Bisherige Protokolle", "Past protocols")}</strong>
        {zeigeLaden && <p className="gedaempft klein">{tr("Protokolle werden geladen …", "Loading protocols …")}</p>}
        {protokollFehler && (
          <div className="pruefung-fehler-box" role="alert">
            <span>{tr(`Protokolle konnten nicht geladen werden: ${protokollFehler}`, `Could not load protocols: ${protokollFehler}`)}</span>
            <button type="button" onClick={ladeProtokolle}>
              {tr("Erneut laden", "Reload")}
            </button>
          </div>
        )}
        {!laedt && !protokollFehler && protokolle && protokolle.length === 0 && (
          <p className="gedaempft klein">
            {tr(
              "Noch keine mündlichen Prüfungen für dieses Fach. Starte oben deine erste Runde.",
              "No oral exams for this subject yet. Start your first round above.",
            )}
          </p>
        )}
        {!laedt && !protokollFehler && protokolle && protokolle.length > 0 && (
          <ul className="muendlich-protokoll-liste">
            {protokolle.map((p) => (
              <li key={p.id} className="muendlich-protokoll-zeile">
                <span>
                  {p.gestartet_am ? new Date(p.gestartet_am).toLocaleDateString(appLocale(sprache)) : tr("Sitzung", "Session")} ·{" "}
                  {p.fragen.length} {p.fragen.length === 1 ? tr("Frage", "question") : tr("Fragen", "questions")}
                  {p.haenger.length > 0 && (
                    <span className="gedaempft klein"> · {tr("offen:", "open:")} {p.haenger.join(", ")}</span>
                  )}
                </span>
                <button type="button" onClick={() => onProtokollOeffnen(p)}>
                  {tr("Protokoll öffnen", "Open protocol")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
