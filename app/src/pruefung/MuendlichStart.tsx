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
import "./pruefung.css";

const STILE: { wert: PrueferStil; text: string }[] = [
  { wert: "wohlwollend", text: "Wohlwollend" },
  { wert: "realistisch", text: "Realistisch" },
  { wert: "streng", text: "Streng" },
];

/**
 * Configuration view for an oral exam (Feynman examiner mode) and list of past
 * oral-exam protocols. Covers Leer, Laden (> 200 ms), Fehler (missing AI /
 * microphone off) and Gefüllt states.
 */
export function MuendlichStart({
  fachId,
  fachTitel,
  themen,
  kiBereit,
  mikrofonDa,
  onGestartet,
  onProtokollOeffnen,
  onVerbindungenOeffnen,
}: {
  fachId: string;
  fachTitel: string;
  themen: string[];
  kiBereit: boolean;
  mikrofonDa: boolean;
  onGestartet: (daten: { sitzungId: string; konfig: MuendlichKonfig }) => void;
  onProtokollOeffnen: (protokoll: MuendlichProtokoll) => void;
  onVerbindungenOeffnen?: () => void;
}) {
  const [gewaehlteThemen, setGewaehlteThemen] = useState<string[]>([]);
  const [dauer, setDauer] = useState("20");
  const [stil, setStil] = useState<PrueferStil>("realistisch");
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
      setFehler("Kein KI-Zugang eingerichtet. Öffne die Verbindungen, um eine mündliche Prüfung zu starten.");
      return;
    }
    const dauerZahl = dauer.trim() ? Number(dauer) : null;
    if (dauerZahl !== null && (!Number.isFinite(dauerZahl) || dauerZahl < 1)) {
      setFehler("Die Dauer muss mindestens 1 Minute betragen oder leer bleiben.");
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
    <div className="stapel" aria-label={`Mündliche Prüfung ${fachTitel}`}>
      {!kiBereit && (
        <div className="pruefung-fehler-box" role="alert">
          <span>Kein KI-Zugang aktiv. Für den Feynman-Prüfer wird eine KI-Verbindung benötigt.</span>
          <a className="verweis" href={hashFuer("verbindungen")} onClick={onVerbindungenOeffnen}>
            Zu Verbindungen
          </a>
        </div>
      )}

      {!mikrofonDa && (
        <div className="pruefung-hinweis pruefung-zeile-abstand" role="status">
          <span>Mikrofon nicht verfügbar. Du kannst die Prüfung per Tippen durchführen.</span>
          <button
            type="button"
            data-testid="muendlich-zu-tippen"
            onClick={() => setEingabe("tippen")}
          >
            Auf Tippen wechseln
          </button>
        </div>
      )}

      <div className="pruefung-raster">
        <label className="pruefung-feld">
          <span>Prüfer-Stil</span>
          <select value={stil} onChange={(e) => setStil(e.target.value as PrueferStil)}>
            {STILE.map((s) => (
              <option key={s.wert} value={s.wert}>
                {s.text}
              </option>
            ))}
          </select>
        </label>
        <label className="pruefung-feld">
          <span>Dauer in Minuten (leer = offen)</span>
          <input
            inputMode="numeric"
            value={dauer}
            placeholder="20"
            onChange={(e) => setDauer(e.target.value)}
          />
        </label>
      </div>

      <div className="pruefung-zeile-abstand">
        <span className="klein gedaempft">Eingabe-Modus</span>
        <div className="auswahl" role="group" aria-label="Eingabe-Modus">
          <button
            type="button"
            data-testid="muendlich-modus-stimme"
            aria-pressed={eingabe === "stimme"}
            disabled
            onClick={() => setEingabe("stimme")}
          >
            Stimme (folgt)
          </button>
          <button
            type="button"
            data-testid="muendlich-modus-tippen"
            aria-pressed={eingabe === "tippen"}
            onClick={() => setEingabe("tippen")}
          >
            Tippen
          </button>
        </div>
      </div>

      {themen.length > 0 && (
        <fieldset className="muendlich-themen">
          <legend>Themen (keines gewählt = ganzes Fach)</legend>
          {themen.map((thema) => (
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
          Whiteboard einbeziehen
        </Schalter>
      </div>
      <div className="pruefung-zeile">
        <Schalter an={blindesLos} onWechsel={setBlindesLos}>
          Blindes Los (Themenname bleibt verborgen)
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
          {startet ? "Prüfung wird gestartet …" : "Mündliche Prüfung starten"}
        </button>
      </div>

      <section className="stapel" aria-label="Bisherige mündliche Prüfungen">
        <strong>Bisherige Protokolle</strong>
        {zeigeLaden && <p className="gedaempft klein">Protokolle werden geladen …</p>}
        {protokollFehler && (
          <div className="pruefung-fehler-box" role="alert">
            <span>Protokolle konnten nicht geladen werden: {protokollFehler}</span>
            <button type="button" onClick={ladeProtokolle}>
              Erneut laden
            </button>
          </div>
        )}
        {!laedt && !protokollFehler && protokolle && protokolle.length === 0 && (
          <p className="gedaempft klein">
            Noch keine mündlichen Prüfungen für dieses Fach. Starte oben deine erste Runde.
          </p>
        )}
        {!laedt && !protokollFehler && protokolle && protokolle.length > 0 && (
          <ul className="muendlich-protokoll-liste">
            {protokolle.map((p) => (
              <li key={p.id} className="muendlich-protokoll-zeile">
                <span>
                  {p.gestartet_am ? new Date(p.gestartet_am).toLocaleDateString("de-AT") : "Sitzung"} ·{" "}
                  {p.fragen.length} {p.fragen.length === 1 ? "Frage" : "Fragen"}
                  {p.haenger.length > 0 && (
                    <span className="gedaempft klein"> · offen: {p.haenger.join(", ")}</span>
                  )}
                </span>
                <button type="button" onClick={() => onProtokollOeffnen(p)}>
                  Protokoll öffnen
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
