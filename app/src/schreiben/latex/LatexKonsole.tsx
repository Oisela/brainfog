import type { LogMeldung } from "./api";

interface Props {
  meldungen: LogMeldung[];
  offen: boolean;
  onUmschalten: () => void;
  /** A click on a message with a line: the editor goes to it. */
  onSpringe: (m: LogMeldung) => void;
  /** „Fehler an Tutor fragen“: the tutor gets the message, the text stays as it is. */
  onTutor: (m: LogMeldung) => void;
  rohLog?: string;
  /** Custom height in px when manually resized (capped by CSS `max-height: 50%`). */
  hoehe?: number | null;
}

/** The compiler's errors and warnings: a badge that opens the list; each line jumps to its place. */
export function LatexKonsole({ meldungen, offen, onUmschalten, onSpringe, onTutor, rohLog, hoehe }: Props) {
  const fehler = meldungen.filter((m) => m.schwere === "fehler").length;
  const warnungen = meldungen.length - fehler;
  return (
    <section
      className="latex-konsole"
      aria-label="Meldungen des Compilers"
      style={offen && hoehe ? { height: `${hoehe}px`, flex: "0 0 auto" } : undefined}
    >
      <button type="button" className="latex-konsole-badge" data-fehler={fehler > 0 || undefined} aria-expanded={offen} onClick={onUmschalten}>
        {fehler} Fehler · {warnungen} {warnungen === 1 ? "Warnung" : "Warnungen"}
      </button>
      {offen && (
        <div className="latex-konsole-inhalt">
          {meldungen.length === 0 ? (
            <p className="gedaempft klein">Keine Meldungen.</p>
          ) : (
            <ul className="latex-fehler">
              {meldungen.map((m, i) => {
                const wo = m.zeile !== null ? `${m.datei ? `${m.datei}, ` : ""}Zeile ${m.zeile}: ` : "";
                return (
                  <li key={i} data-art={m.schwere}>
                    {m.zeile !== null ? (
                      <button type="button" className="verweis" onClick={() => onSpringe(m)}>
                        {wo}
                        {m.text}
                      </button>
                    ) : (
                      <span>{m.text}</span>
                    )}
                    {m.schwere === "fehler" && (
                      <button type="button" className="latex-fehler-btn" onClick={() => onTutor(m)}>
                        Fehler an Tutor fragen
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {rohLog && (
            <details>
              <summary className="klein">Rohes Log anzeigen</summary>
              <pre className="latex-log">{rohLog}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
