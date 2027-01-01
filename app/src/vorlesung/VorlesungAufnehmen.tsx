import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import { markerWort, uhr, vorlesungAufnahme, type MarkerWas, type PcTonStand } from "./aufnahme";
import "./vorlesung.css";

/** Set once he has read the notice about the lecturer's consent; it never comes again (VL5). */
export const EINVERSTAENDNIS_KEY = "lern.vorlesung.einverstaendnis";

const VIER: MarkerWas[] = ["nicht_verstanden", "nachdenken", "spaeter_pruefen", "merken"];
const ZEILE: MarkerWas[] = ["notiz", "todo", "idee"];

/**
 * „Vorlesung aufnehmen“ in a subject (VL5, picture 1): the source, the title the app sets itself,
 * start. The very first time a single notice about the lecturer's consent comes before it. While a
 * recording runs the button leads back to its window instead.
 */
export function VorlesungAufnehmen({
  fach,
  fachTitel,
  onDatei,
}: {
  fach: string;
  fachTitel: string;
  onDatei?: () => void;
}) {
  const [sprache] = useAppSprache();
  const laeuft = useSyncExternalStore(vorlesungAufnahme.abonniere, () => !!vorlesungAufnahme.zustand().stand);
  const [offen, setOffen] = useState(false);
  const [gelesen, setGelesen] = useState(() => lies(EINVERSTAENDNIS_KEY) === "ja");
  const [titel, setTitel] = useState<string | null>(null);
  const [quelle, setQuelle] = useState<"mikro" | "pc" | "datei">("mikro");
  const [pcTon, setPcTon] = useState<PcTonStand | null>(null);
  const [startet, setStartet] = useState(false);
  const aktivRef = useRef(true);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!offen) return;
    let da = true;
    setTitel(null);
    setQuelle("mikro");
    setPcTon(null);
    vorlesungAufnahme.vorschlag(fach).then(
      (t) => da && setTitel(t),
      () => {},
    );
    vorlesungAufnahme.pcTonStand().then((s) => da && setPcTon(s));
    return () => {
      da = false;
    };
  }, [offen, fach]);

  const pcVerfuegbar = pcTon?.verfuegbar === true;
  const pcHinweis =
    pcTon === null
      ? uebersetze(sprache, "Wird geprüft …", "Checking …")
      : pcTon.verfuegbar
        ? uebersetze(sprache, "Moodle, Browser", "Moodle, browser")
        : pcTon.grund || uebersetze(sprache, "PC-Ton ist auf diesem System nicht verfügbar.", "System audio is not available on this system.");

  async function starte() {
    if (quelle === "datei" && onDatei) {
      setOffen(false);
      onDatei();
      return;
    }
    setStartet(true);
    await vorlesungAufnahme.start(fach, quelle === "pc" ? "pc" : "mikro");
    if (!aktivRef.current) return;
    setStartet(false);
    // A failure stands in the status bar; the window of the recording opens itself.
    setOffen(false);
  }

  return (
    <>
      <button type="button" className="vl-knopf" data-testid="vorlesung-aufnehmen" onClick={() => (laeuft ? vorlesungAufnahme.zeige(true) : setOffen(true))}>
        <span className="vl-punkt" aria-hidden="true" />
        {laeuft
          ? uebersetze(sprache, "Zur Aufnahme", "Open recording")
          : uebersetze(sprache, "Vorlesung aufnehmen", "Record lecture")}
      </button>
      {offen && !gelesen && (
        <Dialog
          className="vl-fenster"
          label={uebersetze(sprache, "Einverständnis der Lehrperson", "Lecturer's consent")}
          onSchliessen={() => setOffen(false)}
          portal
        >
          <h2 className="vl-titel">{uebersetze(sprache, "Bevor du aufnimmst", "Before you record")}</h2>
          <p data-testid="vorlesung-einverstaendnis">
            {uebersetze(
              sprache,
              "Für Aufnahmen brauchst du das Einverständnis der Lehrperson (Hausordnung der Hochschule beachten).",
              "You need the lecturer's consent to record (check your university's rules).",
            )}
          </p>
          <div className="vl-fuss">
            <button type="button" onClick={() => setOffen(false)}>
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
            <button
              type="button"
              className="primaer"
              onClick={() => {
                schreib(EINVERSTAENDNIS_KEY, "ja");
                setGelesen(true);
              }}
            >
              {uebersetze(sprache, "Verstanden", "Understood")}
            </button>
          </div>
        </Dialog>
      )}
      {offen && gelesen && (
        <Dialog
          className="vl-fenster"
          label={uebersetze(sprache, "Vorlesung aufnehmen", "Record lecture")}
          onSchliessen={() => setOffen(false)}
          portal
        >
          <h2 className="vl-titel">{uebersetze(sprache, "Vorlesung aufnehmen", "Record lecture")}</h2>
          <p className="gedaempft klein">
            {fachTitel}
            {titel ? ` · ${titel}` : ""}
          </p>
          <fieldset className="vl-quellen">
            <legend className="etikett">{uebersetze(sprache, "Quelle", "Source")}</legend>
            <label className="vl-quelle">
              <input type="radio" name="vl-quelle" checked={quelle === "mikro"} onChange={() => setQuelle("mikro")} />
              <span>
                <b>{uebersetze(sprache, "Mikro", "Microphone")}</b>
                <span className="gedaempft klein">{uebersetze(sprache, "im Hörsaal", "in the lecture hall")}</span>
              </span>
            </label>
            <label className="vl-quelle" aria-disabled={!pcVerfuegbar || undefined}>
              <input
                type="radio"
                name="vl-quelle"
                disabled={!pcVerfuegbar}
                checked={quelle === "pc"}
                onChange={() => pcVerfuegbar && setQuelle("pc")}
              />
              <span>
                <b>{uebersetze(sprache, "PC-Ton", "System audio")}</b>
                <span className="gedaempft klein">{pcHinweis}</span>
              </span>
            </label>
            <label className="vl-quelle" aria-disabled={!onDatei || undefined}>
              <input
                type="radio"
                name="vl-quelle"
                disabled={!onDatei}
                checked={quelle === "datei"}
                onChange={() => onDatei && setQuelle("datei")}
              />
              <span>
                <b>{uebersetze(sprache, "Datei", "File")}</b>
                <span className="gedaempft klein">
                  {onDatei
                    ? "mp3, mp4, wav …"
                    : uebersetze(sprache, "mp3, mp4 · kommt noch", "mp3, mp4 · coming soon")}
                </span>
              </span>
            </label>
          </fieldset>
          {quelle === "pc" && (
            <p className="gedaempft klein vl-hinweis" role="note" data-testid="vl-pc-hinweis">
              {uebersetze(
                sprache,
                "Hinweis: Bei PC-Ton läuft alles mit, was der PC abspielt.",
                "Note: System audio records everything playing on your computer.",
              )}
            </p>
          )}
          <div className="vl-fuss">
            <button type="button" onClick={() => setOffen(false)}>
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
            <button type="button" className="primaer" data-testid="vorlesung-starten" disabled={startet} onClick={() => void starte()}>
              {quelle === "datei"
                ? uebersetze(sprache, "Datei wählen", "Choose file")
                : uebersetze(sprache, "Aufnahme starten", "Start recording")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/**
 * The window of the running recording (VL5, picture 2): clock, level, four large buttons, one line
 * for a note, a todo or an idea, and the markers set so far with their minute. Closing it leaves
 * the recording running; the status bar and the subject's button lead back.
 */
export function AufnahmeFenster() {
  const [sprache] = useAppSprache();
  const z = useSyncExternalStore(vorlesungAufnahme.abonniere, vorlesungAufnahme.zustand);
  const [art, setArt] = useState<MarkerWas>("notiz");
  const [text, setText] = useState("");
  const sortierteMarker = useMemo(() => [...z.marker].reverse(), [z.marker]);
  const s = z.stand;
  if (!s || !z.fenster) return null;

  function sende() {
    const t = text.trim();
    if (!t) return;
    setText("");
    void vorlesungAufnahme.marker(art, t);
  }

  return (
    <Dialog
      className="vl-fenster vl-aufnahme"
      label={uebersetze(sprache, "Vorlesungsaufnahme", "Lecture recording")}
      onSchliessen={() => vorlesungAufnahme.zeige(false)}
      portal
      fangTasten
    >
      <header className="vl-kopf">
        <span className="vl-kopf-titel">
          {!s.pausiert && <span className="vl-punkt" aria-hidden="true" />}
          {s.titel}
        </span>
        <span className="vl-kopf-knoepfe">
          <button type="button" className="klein" onClick={() => void vorlesungAufnahme.pause(!s.pausiert)}>
            {s.pausiert ? uebersetze(sprache, "Weiter", "Resume") : uebersetze(sprache, "Pause", "Pause")}
          </button>
          <button type="button" className="klein" onClick={() => void vorlesungAufnahme.stopp()}>
            {uebersetze(sprache, "Stopp", "Stop")}
          </button>
          <button
            type="button"
            className="klein"
            title={uebersetze(sprache, "Die Aufnahme läuft weiter", "The recording keeps running")}
            onClick={() => vorlesungAufnahme.zeige(false)}
          >
            {uebersetze(sprache, "Schließen", "Close")}
          </button>
        </span>
      </header>
      <p
        className="vl-uhr"
        role="timer"
        aria-label={uebersetze(sprache, "Dauer der Aufnahme", "Recording duration")}
        data-testid="vorlesung-uhr"
      >
        {uhr(s.sekunden)}
        {s.pausiert && <span className="vl-pause"> {uebersetze(sprache, "Pause", "Paused")}</span>}
      </p>
      <p className="vl-pegel">{!s.pausiert && <MikrofonPegel />}</p>
      <div className="vl-vier" role="group" aria-label={uebersetze(sprache, "Marker setzen", "Add marker")}>
        {VIER.map((was) => (
          <button key={was} type="button" className="vl-marker-knopf" data-was={was} onClick={() => void vorlesungAufnahme.marker(was)}>
            {markerWort(was, sprache)}
          </button>
        ))}
      </div>
      <form
        className="vl-zeile"
        onSubmit={(e) => {
          e.preventDefault();
          sende();
        }}
      >
        <select aria-label={uebersetze(sprache, "Art der Zeile", "Marker type")} value={art} onChange={(e) => setArt(e.target.value as MarkerWas)}>
          {ZEILE.map((was) => (
            <option key={was} value={was}>
              {markerWort(was, sprache)}
            </option>
          ))}
        </select>
        <input
          aria-label={uebersetze(sprache, "Notiz, Todo oder Idee", "Note, todo or idea")}
          placeholder={uebersetze(sprache, "Notiz, Todo oder Idee tippen …", "Type note, todo or idea …")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" disabled={!text.trim()}>
          {uebersetze(sprache, "Setzen", "Add")}
        </button>
      </form>
      {z.meldung && (
        <p className="fehler klein" role="alert">
          {z.meldung}
        </p>
      )}
      {sortierteMarker.length === 0 ? (
        <p className="gedaempft klein">
          {uebersetze(
            sprache,
            "Noch kein Marker. Ein Tipp auf einen Knopf merkt sich die Minute.",
            "No markers yet. Tapping a button saves the current timestamp.",
          )}
        </p>
      ) : (
        <ol className="vl-liste" aria-label={uebersetze(sprache, "Gesetzte Marker", "Added markers")} data-testid="vorlesung-marker">
          {/* The youngest on top: that is the one he just set. */}
          {sortierteMarker.map((m) => (
            <li key={m.id} data-was={m.was}>
              <span className="vl-minute">{uhr(m.sekunde)}</span>
              <span className="vl-was">{markerWort(m.was, sprache)}</span>
              {m.text && <span className="vl-text">{m.text}</span>}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
