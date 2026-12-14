import { useEffect, useRef, useState } from "react";
import {
  korrekturStand,
  korrekturVorschlagHolen,
  type KorrekturStand,
  type KorrekturVorschlag,
} from "../api";
import { fotoAlsBase64 } from "./foto";
import { punkteText, tutorVorschlagText, zahlText } from "./pruefungen-darstellung";

/**
 * One part sent to the tutor, as an option of the correction. What comes back is a proposal: only
 * `onUebernehmen` fills the fields of the part, and saving them stays the learner's decision.
 */
export function KorrekturTutor({
  probe,
  nr,
  start,
  onUebernehmen,
}: {
  probe: string;
  nr: string;
  /** The newest proposal for this part, from an earlier visit. */
  start: KorrekturVorschlag | null;
  onUebernehmen: (v: KorrekturVorschlag) => void;
}) {
  const [offen, setOffen] = useState(false);
  const [text, setText] = useState("");
  const [foto, setFoto] = useState<{ name: string; daten: string } | null>(null);
  const [stand, setStand] = useState<KorrekturStand | null>(null);
  const [vorschlag, setVorschlag] = useState<KorrekturVorschlag | null>(start);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [kosten, setKosten] = useState<number | null>(null);
  const gefuellt = useRef(false);

  useEffect(() => setVorschlag(start), [start]);

  // Asked again when the answer changes: the cost shown is the cost of this very answer.
  const hatFoto = foto !== null;
  useEffect(() => {
    if (!offen) return;
    let aktuell = true;
    const warte = window.setTimeout(() => {
      korrekturStand(probe, nr, text, hatFoto).then(
        (s) => {
          if (!aktuell) return;
          setStand(s);
          if (!gefuellt.current && s.antwort) setText((t) => t || (s.antwort ?? ""));
          gefuellt.current = true;
        },
        (e) => aktuell && setFehler(String(e)),
      );
    }, 200);
    return () => {
      aktuell = false;
      window.clearTimeout(warte);
    };
  }, [offen, probe, nr, text, hatFoto]);

  async function waehleFoto(datei: File | undefined) {
    if (!datei) return;
    setFehler(null);
    try {
      setFoto({ name: datei.name, daten: await fotoAlsBase64(datei) });
    } catch {
      setFehler("Das Foto ließ sich nicht lesen.");
    }
  }

  async function hole() {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    setKosten(null);
    try {
      const e = await korrekturVorschlagHolen(probe, nr, text, foto?.daten ?? null);
      setVorschlag(e.vorschlag);
      setKosten(e.kosten_usd);
    } catch (e) {
      setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      setLaeuft(false);
    }
  }

  return (
    // The keys of this block are its own: Enter in the text must not save the points of the part.
    <details
      className="probe-text korrektur-tutor"
      onToggle={(e) => setOffen(e.currentTarget.open)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <summary>Vom Tutor korrigieren lassen</summary>
      <div className="probe-text-inhalt stapel">
        <p className="gedaempft klein">
          {`Für offene Fragen: Was würde ${stand?.prof ?? "der Professor"} geben? Bei Ja-oder-Nein-Aufgaben reicht deine eigene Korrektur.`}
        </p>
        <label className="stapel">
          <span className="gedaempft klein">Deine Antwort, getippt</span>
          <textarea
            className="korrektur-antwort"
            aria-label={`Antwort zu Teilaufgabe ${nr}`}
            rows={4}
            spellCheck={false}
            value={text}
            disabled={laeuft}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <label className="klein">
          <span className="gedaempft">{foto ? `Foto: ${foto.name} ` : "oder ein Foto deiner Rechnung "}</span>
          <input
            type="file"
            accept="image/*"
            aria-label={`Foto zu Teilaufgabe ${nr}`}
            disabled={laeuft}
            onChange={(e) => void waehleFoto(e.target.files?.[0])}
          />
        </label>
        {foto && <p className="gedaempft klein">Das Foto geht nur für diesen Aufruf zum Tutor und wird nicht gespeichert.</p>}
        {stand && !stand.hat_loesung && stand.hat_aufgabe && (
          <p className="gedaempft klein">Es gibt keine hinterlegte Lösung, der Vorschlag bleibt deshalb ungewiss.</p>
        )}
        {stand?.grund && <p className="gedaempft klein">{stand.grund}</p>}
        <div className="zeile-knoepfe">
          <button disabled={laeuft || !stand?.bereit} onClick={() => void hole()}>
            {laeuft ? "Der Tutor liest …" : "Vorschlag holen"}
          </button>
          {stand?.kosten_usd != null && (
            <span className="gedaempft klein">{`Kostet höchstens ${stand.kosten_usd.toFixed(2)} $.`}</span>
          )}
        </div>
        {fehler && <p className="fehler klein">{fehler}</p>}
        {vorschlag && (
          <div className="korrektur-vorschlag stapel" data-testid="korrektur-vorschlag">
            <p>
              <b>{tutorVorschlagText(vorschlag)}</b>
              {vorschlag.begrenzt && <span className="gedaempft klein"> · auf 0 bis {zahlText(vorschlag.max)} begrenzt</span>}
            </p>
            <p>{vorschlag.begruendung}</p>
            {kosten !== null && <p className="gedaempft klein">{`Der Aufruf hat ${kosten.toFixed(2)} $ gekostet.`}</p>}
            <p className="gedaempft klein">Das ist ein Vorschlag. Die Entscheidung bleibt bei dir.</p>
            {vorschlag.punkte !== null && (
              <button onClick={() => onUebernehmen(vorschlag)}>{`${punkteText(vorschlag.punkte)} ins Feld übernehmen`}</button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
