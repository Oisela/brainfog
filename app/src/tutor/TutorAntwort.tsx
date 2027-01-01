import { memo, useEffect, useMemo, useRef, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { Markdown } from "../markdown/Markdown";
import { kopiereInZwischenablage } from "../zwischenablage";
import "./tutor.css";

// The subscription path writes each tool call as its own paragraph (`abo_motor.rs`); the API path writes none.
const AUFRUF = /^\*Werkzeug( schreibt)?: `([A-Za-z0-9_]*)`\*$/;
const KOPIERT_MS = 1500;

const VORWISSEN_CHECK_ZU = /^```vorwissen-check[^\n]*\n[\s\S]*?^```[ \t]*$/gim;
const VORWISSEN_CHECK_OFFEN = /(?:^|\n)```vorwissen-check[^\n]*[\s\S]*$/i;

/** Splits the tool-call lines off an answer and hides structured vorwissen-check blocks. */
export function trenneWerkzeuge(text: string): { text: string; werkzeuge: string[] } {
  const werkzeuge: string[] = [];
  const ohneCheck = text.replace(VORWISSEN_CHECK_ZU, "").replace(VORWISSEN_CHECK_OFFEN, "");
  const rest = ohneCheck.split("\n").filter((zeile) => {
    const m = AUFRUF.exec(zeile.trim());
    if (m) werkzeuge.push(m[1] ? `${m[2]} (schreibt)` : m[2]);
    return !m;
  });
  return { text: rest.join("\n").replace(/\n{3,}/g, "\n\n").trim(), werkzeuge };
}

/** Subtle copy button for a tutor answer: icon, brief confirmation, no unhandled rejection if clipboard fails. */
export function AntwortKopierKnopf({ text }: { text: string }) {
  const [kopiert, setKopiert] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aktiv = useRef(true);

  useEffect(() => {
    aktiv.current = true;
    return () => {
      aktiv.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  async function kopiere() {
    try {
      await kopiereInZwischenablage(text);
      if (!aktiv.current) return;
      setKopiert(true);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setKopiert(false);
        timer.current = null;
      }, KOPIERT_MS);
    } catch {
      // Clipboard unavailable or denied: stay quiet without unhandled rejection.
    }
  }

  const beschriftung = kopiert ? "Kopiert" : "Antwort kopieren";
  return (
    <div className="tutor-antwort-aktionen">
      <button
        type="button"
        className="tutor-kopieren"
        data-kopiert={kopiert ? "ja" : undefined}
        aria-label={beschriftung}
        title={beschriftung}
        onClick={() => void kopiere()}
      >
        <SymbolBild name={kopiert ? "haken" : "kopieren"} groesse={15} />
        {kopiert && <span>Kopiert</span>}
      </button>
    </div>
  );
}

/** A tutor answer: the text, a quiet copy button, and the tools it used as one muted line. */
export const TutorAntwort = memo(function TutorAntwort({
  text,
  streaming,
}: {
  text: string;
  streaming?: boolean;
}) {
  const t = useMemo(() => trenneWerkzeuge(text), [text]);
  return (
    <>
      {t.werkzeuge.length > 0 && (
        <details className="tutor-werkzeuge klein gedaempft">
          <summary>{t.werkzeuge.length === 1 ? "1 Werkzeug genutzt" : `${t.werkzeuge.length} Werkzeuge genutzt`}</summary>
          <span className="mono">{t.werkzeuge.join(", ")}</span>
        </details>
      )}
      {t.text && (
        <>
          <Markdown text={t.text} latexKlammern streaming={streaming} />
          <AntwortKopierKnopf text={t.text} />
        </>
      )}
    </>
  );
});
