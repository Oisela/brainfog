import { useEffect, useRef, useSyncExternalStore } from "react";
import { istAltGr } from "../layout/tastatur";
import { sprachAufnahme, type Aufnahme } from "./aufnahme";
import { schreibtText, SpracheFehler, useAufnahme, useLaufzeit } from "./DiktatKnopf";
import { GEDANKE, gedanken as standardGedanken, type Gedanken } from "./gedanke";
import "./sprache.css";

/** How long "Gesammelt" stays: long enough to click, short enough not to stay in the way. */
const MELDUNG_MS = 8000;

export function istGedankeTaste(e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat: boolean; isComposing?: boolean; getModifierState?: (keyArg: "AltGraph") => boolean }): boolean {
  return !e.isComposing && !istAltGr(e) && e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === "g";
}

interface Props {
  /** Opens a note in the notes view. */
  onOeffne: (id: string) => void;
  gedanken?: Gedanken;
  aufnahme?: Aufnahme;
}

/**
 * Alt+G from anywhere in the app: talk, and the words land under "Gedanken" in the notes. A thin
 * bar instead of a dialog, because nothing is to decide and the view underneath keeps working.
 */
export function GedankeLeiste({ onOeffne, gedanken = standardGedanken, aufnahme = sprachAufnahme }: Props) {
  const a = useAufnahme(aufnahme);
  const g = useSyncExternalStore(gedanken.abonniere, gedanken.zustand, gedanken.zustand);
  const meins = a.besitzer === GEDANKE;
  const hoert = meins && a.phase === "hoert";
  const schreibt = meins && a.phase === "schreibt";
  const fehler = a.fehler?.besitzer === GEDANKE ? a.fehler.text : null;
  const hinweis = a.hinweis?.besitzer === GEDANKE ? a.hinweis.text : null;
  const laufzeit = useLaufzeit(hoert);
  const gRef = useRef(gedanken);
  gRef.current = gedanken;
  const aRef = useRef(aufnahme);
  aRef.current = aufnahme;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.isComposing) return;
      const laeuft = aRef.current.zustand().besitzer === GEDANKE && aRef.current.zustand().phase === "hoert";
      if (e.key === "Escape" && laeuft) {
        e.preventDefault();
        e.stopPropagation();
        gRef.current.verwirf();
      } else if (istGedankeTaste(e)) {
        e.preventDefault();
        gRef.current.umschalten();
      }
    }
    // In the capture phase, so it works from inside fields and lists that keep their keys.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => () => gRef.current.verwirf(), []);

  useEffect(() => {
    if (g.meldung?.art !== "gesammelt") return;
    const uhr = setTimeout(() => gedanken.vergissMeldung(), MELDUNG_MS);
    return () => clearTimeout(uhr);
  }, [g.meldung, gedanken]);

  if (!hoert && !schreibt && !fehler && !hinweis && !g.meldung) return null;
  return (
    <div className="gedanke-leiste" data-testid="gedanke-leiste">
      {hoert && (
        <span role="status">
          <span className="gedanke-punkt" aria-hidden="true" />{" "}
          {a.teil ? (
            <span className="diktat-vorschau" data-testid="diktat-vorschau">
              {a.teil}
            </span>
          ) : (
            <>Ich höre zu {laufzeit}.</>
          )}{" "}
          <kbd>Alt+G</kbd> beendet, <kbd>Esc</kbd> verwirft.
        </span>
      )}
      {schreibt && <span role="status">{schreibtText(a.stand)}</span>}
      {hinweis && (
        <span className="klein gedaempft" role="status" data-testid="sprache-hinweis">
          {hinweis}
        </span>
      )}
      {fehler && <SpracheFehler text={fehler} />}
      {g.meldung?.art === "fehler" && <SpracheFehler text={g.meldung.text} />}
      {/* A send failure or idle notice stays until dismissed; the bar must not stand in the way forever. */}
      {(fehler || g.meldung?.art === "fehler" || (hinweis && !hoert && !schreibt)) && (
        <button
          className="verweis"
          data-testid="gedanke-schliessen"
          onClick={() => {
            aufnahme.vergissFehler();
            gedanken.vergissMeldung();
          }}
        >
          Schließen
        </button>
      )}
      {g.meldung?.art === "gesammelt" && (
        <span role="status">
          Gesammelt: {g.meldung.titel}{" "}
          <button
            className="verweis"
            data-testid="gedanke-oeffnen"
            onClick={() => {
              const id = g.meldung?.art === "gesammelt" ? g.meldung.id : null;
              gedanken.vergissMeldung();
              if (id) onOeffne(id);
            }}
          >
            Ansehen
          </button>
        </span>
      )}
    </div>
  );
}
