import { useEffect } from "react";
import { meldeStartseite } from "../buehne/zustand";
import { laufText, STUFEN_SATZ, stufenName } from "./spieler-darstellung";
import type { Voraussetzung } from "../../../typen/Voraussetzung";
import { Markdown } from "../markdown/Markdown";
import type { LektionKurz, Stand, Stufe } from "./typen";

const STUFEN: readonly Stufe[] = ["C", "H", "A"];

interface Props {
  lektion: LektionKurz;
  /** Where the lesson sits, e.g. "1.2 in Kristallstruktur"; `null` without a topic. */
  ort: string | null;
  /** The lesson that was started and not finished, if any. */
  laufend: Stand | null;
  /** The core's reason when a start was refused. */
  zeile?: string | null;
  /** Prerequisites that do not sit yet (`lernen::unsichere_voraussetzungen`). */
  voraussetzungen?: readonly Voraussetzung[];
  /** Opens a node in "Gehirn". */
  onKnoten?: (id: string) => void;
  onStart: (stufe: Stufe) => void;
  onWeiter: () => void;
  onZurueck: () => void;
}

/**
 * Before a lesson starts: how to learn it. Three plain choices, one sentence each; the usual
 * level (from the progress log) is the main button. No stage colors: the letter names the mask,
 * the stages themselves are kept by the Lernzentrale for now.
 */
export function StartWahl({ lektion, ort, laufend, zeile = null, voraussetzungen = [], onKnoten, onStart, onWeiter, onZurueck }: Props) {
  const selbst = laufend?.lektion === lektion.id;
  const andere = laufend && !selbst ? laufend : null;
  useEffect(() => {
    meldeStartseite(lektion.id);
    return () => meldeStartseite(null);
  }, [lektion.id]);
  const meta = [ort, lektion.dauer_min !== null ? `etwa ${lektion.dauer_min} min` : null].filter(Boolean).join(", ");

  return (
    <section className="ansicht startwahl" data-testid="startwahl" aria-labelledby="startwahl-titel">
      <nav className="brotkrumen klein" aria-label="Pfad">
        <button className="verweis" onClick={onZurueck}>
          Lektionen
        </button>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{lektion.titel}</span>
      </nav>
      <header className="startwahl-kopf">
        <h1 id="startwahl-titel">{lektion.titel}</h1>
        {meta && <p className="klein gedaempft">{meta}</p>}
      </header>

      {selbst && laufend && (
        <div className="weiterlernen">
          <div className="weiterlernen-text">
            <span className="etikett">Läuft gerade</span>
            <span className="klein gedaempft">{laufText(laufend)}</span>
          </div>
          <button className="primaer" onClick={onWeiter} autoFocus>
            Weiterlernen
          </button>
        </div>
      )}

      {andere && (
        <p className="startwahl-hinweis klein">
          <span>„{andere.titel}“ läuft noch. Startest du hier, endet sie, offene Schritte bleiben einfach offen.</span>{" "}
          <button className="verweis" onClick={onWeiter}>
            Zurück zu „{andere.titel}“
          </button>
        </p>
      )}
      {voraussetzungen.length > 0 && (
        <section className="startwahl-hinweis klein" data-testid="voraussetzungen" aria-labelledby="voraussetzungen-titel">
          <h2 id="voraussetzungen-titel" className="etikett">
            Erst auffrischen
          </h2>
          <p>Dieser Lernpfad setzt das voraus, und es sitzt noch nicht:</p>
          <ul>
            {voraussetzungen.map((v) => (
              <li key={v.knoten}>
                <strong>{v.titel}</strong>
                {onKnoten && (
                  <>
                    {" "}
                    <button className="verweis" onClick={() => onKnoten(v.knoten)}>
                      Im Gehirn ansehen
                    </button>
                  </>
                )}
                {v.aussage && <Markdown text={v.aussage} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="startwahl-frage">{selbst ? "Neu beginnen" : "Wie willst du lernen?"}</h2>
      <div className="startwahl-optionen" role="group" aria-label="Stufe wählen">
        {STUFEN.map((s) => {
          const haupt = !selbst && s === lektion.stufe;
          return (
            <button
              key={s}
              className={haupt ? "startwahl-option primaer" : "startwahl-option"}
              data-testid={`stufe-${s}`}
              onClick={() => onStart(s)}
              autoFocus={haupt}
            >
              <span className="modus-zeichen" aria-hidden="true">
                {s}
              </span>
              <span className="startwahl-text">
                <span className="startwahl-name">{stufenName(s)}</span>
                <span className="startwahl-satz">{STUFEN_SATZ[s]}</span>
              </span>
            </button>
          );
        })}
      </div>

      {zeile && (
        <p className="gedaempft" role="status">
          {zeile}
        </p>
      )}
    </section>
  );
}
