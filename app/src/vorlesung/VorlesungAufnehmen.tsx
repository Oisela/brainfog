import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog } from "../design/Dialog";
import { lies, schreib } from "../einstellungen/speicher";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import { MARKER_WORT, uhr, vorlesungAufnahme, type MarkerWas, type PcTonStand } from "./aufnahme";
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
  const laeuft = useSyncExternalStore(vorlesungAufnahme.abonniere, () => !!vorlesungAufnahme.zustand().stand);
  const [offen, setOffen] = useState(false);
  const [gelesen, setGelesen] = useState(() => lies(EINVERSTAENDNIS_KEY) === "ja");
  const [titel, setTitel] = useState<string | null>(null);
  const [quelle, setQuelle] = useState<"mikro" | "pc" | "datei">("mikro");
  const [pcTon, setPcTon] = useState<PcTonStand | null>(null);
  const [startet, setStartet] = useState(false);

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
      ? "Wird geprüft …"
      : pcTon.verfuegbar
        ? "Moodle, Browser"
        : pcTon.grund || "PC-Ton ist auf diesem System nicht verfügbar.";

  async function starte() {
    if (quelle === "datei" && onDatei) {
      setOffen(false);
      onDatei();
      return;
    }
    setStartet(true);
    await vorlesungAufnahme.start(fach, quelle === "pc" ? "pc" : "mikro");
    setStartet(false);
    // A failure stands in the status bar; the window of the recording opens itself.
    setOffen(false);
  }

  return (
    <>
      <button type="button" className="vl-knopf" data-testid="vorlesung-aufnehmen" onClick={() => (laeuft ? vorlesungAufnahme.zeige(true) : setOffen(true))}>
        <span className="vl-punkt" aria-hidden="true" />
        {laeuft ? "Zur Aufnahme" : "Vorlesung aufnehmen"}
      </button>
      {offen && !gelesen && (
        <Dialog className="vl-fenster" label="Einverständnis der Lehrperson" onSchliessen={() => setOffen(false)} portal>
          <h2 className="vl-titel">Bevor du aufnimmst</h2>
          <p data-testid="vorlesung-einverstaendnis">Für Aufnahmen brauchst du das Einverständnis der Lehrperson (Hausordnung der Hochschule beachten).</p>
          <div className="vl-fuss">
            <button type="button" onClick={() => setOffen(false)}>
              Abbrechen
            </button>
            <button
              type="button"
              className="primaer"
              onClick={() => {
                schreib(EINVERSTAENDNIS_KEY, "ja");
                setGelesen(true);
              }}
            >
              Verstanden
            </button>
          </div>
        </Dialog>
      )}
      {offen && gelesen && (
        <Dialog className="vl-fenster" label="Vorlesung aufnehmen" onSchliessen={() => setOffen(false)} portal>
          <h2 className="vl-titel">Vorlesung aufnehmen</h2>
          <p className="gedaempft klein">
            {fachTitel}
            {titel ? ` · ${titel}` : ""}
          </p>
          <fieldset className="vl-quellen">
            <legend className="etikett">Quelle</legend>
            <label className="vl-quelle">
              <input type="radio" name="vl-quelle" checked={quelle === "mikro"} onChange={() => setQuelle("mikro")} />
              <span>
                <b>Mikro</b>
                <span className="gedaempft klein">im Hörsaal</span>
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
                <b>PC-Ton</b>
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
                <b>Datei</b>
                <span className="gedaempft klein">{onDatei ? "mp3, mp4, wav …" : "mp3, mp4 · kommt noch"}</span>
              </span>
            </label>
          </fieldset>
          {quelle === "pc" && (
            <p className="gedaempft klein vl-hinweis" role="note" data-testid="vl-pc-hinweis">
              Hinweis: Bei PC-Ton läuft alles mit, was der PC abspielt.
            </p>
          )}
          <div className="vl-fuss">
            <button type="button" onClick={() => setOffen(false)}>
              Abbrechen
            </button>
            <button type="button" className="primaer" data-testid="vorlesung-starten" disabled={startet} onClick={() => void starte()}>
              {quelle === "datei" ? "Datei wählen" : "Aufnahme starten"}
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
  const z = useSyncExternalStore(vorlesungAufnahme.abonniere, vorlesungAufnahme.zustand);
  const [art, setArt] = useState<MarkerWas>("notiz");
  const [text, setText] = useState("");
  const [referenz, setReferenz] = useState("");
  const s = z.stand;
  if (!s || !z.fenster) return null;

  function sende() {
    const t = text.trim();
    if (!t) return;
    const r = referenz.trim();
    setText("");
    setReferenz("");
    void (r ? vorlesungAufnahme.marker(art, t, r) : vorlesungAufnahme.marker(art, t));
  }

  return (
    <Dialog className="vl-fenster vl-aufnahme" label="Vorlesungsaufnahme" onSchliessen={() => vorlesungAufnahme.zeige(false)} portal fangTasten>
      <header className="vl-kopf">
        <span className="vl-kopf-titel">
          {!s.pausiert && <span className="vl-punkt" aria-hidden="true" />}
          {s.titel}
        </span>
        <span className="vl-kopf-knoepfe">
          <button type="button" className="klein" onClick={() => void vorlesungAufnahme.pause(!s.pausiert)}>
            {s.pausiert ? "Weiter" : "Pause"}
          </button>
          <button type="button" className="klein" onClick={() => void vorlesungAufnahme.stopp()}>
            Stopp
          </button>
          <button type="button" className="klein" title="Die Aufnahme läuft weiter" onClick={() => vorlesungAufnahme.zeige(false)}>
            Schließen
          </button>
        </span>
      </header>
      <p className="vl-uhr" role="timer" aria-label="Dauer der Aufnahme" data-testid="vorlesung-uhr">
        {uhr(s.sekunden)}
        {s.pausiert && <span className="vl-pause"> Pause</span>}
      </p>
      <p className="vl-pegel">{!s.pausiert && <MikrofonPegel />}</p>
      <div className="vl-vier" role="group" aria-label="Marker setzen">
        {VIER.map((was) => (
          <button key={was} type="button" className="vl-marker-knopf" data-was={was} onClick={() => void vorlesungAufnahme.marker(was)}>
            {MARKER_WORT[was]}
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
        <select aria-label="Art der Zeile" value={art} onChange={(e) => setArt(e.target.value as MarkerWas)}>
          {ZEILE.map((was) => (
            <option key={was} value={was}>
              {MARKER_WORT[was]}
            </option>
          ))}
        </select>
        <input aria-label="Notiz, Todo oder Idee" placeholder="Notiz, Todo oder Idee tippen …" value={text} onChange={(e) => setText(e.target.value)} />
        <input aria-label="Referenz (optional)" placeholder="Referenz (z. B. Skript S. 4)" value={referenz} onChange={(e) => setReferenz(e.target.value)} />
        <button type="submit" disabled={!text.trim()}>
          Setzen
        </button>
      </form>
      {z.meldung && (
        <p className="fehler klein" role="alert">
          {z.meldung}
        </p>
      )}
      {z.marker.length === 0 ? (
        <p className="gedaempft klein">Noch kein Marker. Ein Tipp auf einen Knopf merkt sich die Minute.</p>
      ) : (
        <ol className="vl-liste" aria-label="Gesetzte Marker" data-testid="vorlesung-marker">
          {/* The youngest on top: that is the one he just set. */}
          {[...z.marker].reverse().map((m) => (
            <li key={m.id} data-was={m.was}>
              <span className="vl-minute">{uhr(m.sekunde)}</span>
              <span className="vl-was">{MARKER_WORT[m.was]}</span>
              {m.text && <span className="vl-text">{m.text}</span>}
              {m.referenz && <span className="gedaempft klein">{m.referenz}</span>}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
