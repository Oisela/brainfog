import { Markdown } from "../markdown/Markdown";
import "./tutor.css";

// The subscription path writes each tool call as its own paragraph (`abo_motor.rs`); the API path writes none.
const AUFRUF = /^\*Werkzeug( schreibt)?: `([A-Za-z0-9_]*)`\*$/;

/** Splits the tool-call lines off an answer, so they can stand as one small line. */
export function trenneWerkzeuge(text: string): { text: string; werkzeuge: string[] } {
  const werkzeuge: string[] = [];
  const rest = text.split("\n").filter((zeile) => {
    const m = AUFRUF.exec(zeile.trim());
    if (m) werkzeuge.push(m[1] ? `${m[2]} (schreibt)` : m[2]);
    return !m;
  });
  return { text: rest.join("\n").replace(/\n{3,}/g, "\n\n").trim(), werkzeuge };
}

/** A tutor answer: the text, and the tools it used as one muted line that opens to their names. */
export function TutorAntwort({ text }: { text: string }) {
  const t = trenneWerkzeuge(text);
  return (
    <>
      {t.werkzeuge.length > 0 && (
        <details className="tutor-werkzeuge klein gedaempft">
          <summary>{t.werkzeuge.length === 1 ? "1 Werkzeug genutzt" : `${t.werkzeuge.length} Werkzeuge genutzt`}</summary>
          <span className="mono">{t.werkzeuge.join(", ")}</span>
        </details>
      )}
      {t.text && <Markdown text={t.text} latexKlammern />}
    </>
  );
}
