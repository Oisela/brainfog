import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { SymbolBild } from "../../design/SymbolBild";
import "../schreiben.css";
import "./latex.css";

/** How long the zoom between card and workplace takes; short, so it never feels slow. */
const ZOOM_MS = 220;

export interface LatexKarteProps {
  titel: string;
  /** The first page of the compiled PDF, drawn small. */
  seite: ReactNode;
  stand: string;
  oeffne: (von: DOMRect) => void;
}

/** A LaTeX project as a card on the whiteboard: its PDF's first page; a click zooms into the workplace. */
export function LatexKarte({ titel, seite, stand, oeffne }: LatexKarteProps) {
  const karte = useRef<HTMLButtonElement>(null);
  return (
    <button type="button" ref={karte} className="latex-karte" aria-label={`${titel} öffnen`} onClick={() => oeffne(karte.current!.getBoundingClientRect())}>
      <span className="latex-karte-kopf">
        <SymbolBild name="text" />
        <span className="latex-karte-titel">{titel}</span>
      </span>
      <span className="latex-karte-seite">{seite}</span>
      <span className="latex-karte-stand">{stand}</span>
    </button>
  );
}

export interface LatexArbeitsplatzProps {
  titel: string;
  quelle: string;
  aendern: (text: string) => void;
  /** The compiled page(s); the app puts the real PDF here. */
  vorschau: ReactNode;
  /** "übersetzt vor 2 s", "Fehler in Zeile 14" … */
  status: string;
  /** The card it opened from: the workplace grows out of it and shrinks back into it. */
  von: DOMRect | null;
  zu: () => void;
  /** The board this project lies on, small, to keep it in sight beside the text. */
  whiteboard?: ReactNode;
  /** Settings in the head (auto render, compile, zoom). */
  einstellungen?: ReactNode;
  /** The compiler's errors and warnings, under the source. */
  fehler?: ReactNode;
  /** The writing coach's marks in the text. */
  marken?: LatexMarke[];
}

/** A writing-coach mark: the first place of `text` in the source, with its hint on hover, drawn like the coach's in notes. */
export type LatexMarke = { text: string; hinweis: string; art: "falsch" | "grammatik" | "zeichen" };

/** The LaTeX source in CodeMirror, with the writing coach's marks. */
export function LatexQuelle({ quelle, aendern, marken = [] }: { quelle: string; aendern: (text: string) => void; marken?: LatexMarke[] }) {
  const editor = useRef<HTMLDivElement>(null);
  const aendernRef = useRef(aendern);
  aendernRef.current = aendern;
  useEffect(() => {
    // shortcut: marks are placed once at opening and do not follow edits; the coach recomputes them.
    const stellen = marken
      .map((m) => ({ m, von: quelle.indexOf(m.text) }))
      .filter(({ von }) => von >= 0)
      .sort((a, b) => a.von - b.von)
      .map(({ m, von }) => Decoration.mark({ class: `schreib-${m.art}`, attributes: { title: m.hinweis } }).range(von, von + m.text.length));
    const view = new EditorView({
      parent: editor.current!,
      state: EditorState.create({
        doc: quelle,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.decorations.of(Decoration.set(stellen)),
          EditorView.updateListener.of((u) => u.docChanged && aendernRef.current(u.state.doc.toString())),
        ],
      }),
    });
    return () => view.destroy();
    // The editor owns the text once open; a new `quelle` from outside would reset the cursor.
  }, []);
  return <div className="latex-quelle" ref={editor} />;
}

/**
 * Overleaf-like workplace, LaTeX left, PDF right. Opens as a zoom out of its card on the whiteboard
 * and closes back into it (transform only, so it stays fluid).
 */
export function LatexArbeitsplatz({ titel, quelle, aendern, vorschau, status, von, zu, whiteboard, einstellungen, fehler, marken }: LatexArbeitsplatzProps) {
  const [daneben, setDaneben] = useState(false);
  const wurzel = useRef<HTMLDivElement>(null);

  const zoom = (rueckwaerts: boolean) => {
    const el = wurzel.current;
    if (!el || !von) return undefined;
    const ziel = el.getBoundingClientRect();
    const klein = `translate(${von.left - ziel.left}px, ${von.top - ziel.top}px) scale(${von.width / ziel.width}, ${von.height / ziel.height})`;
    const bilder = [{ transform: klein, opacity: 0.4 }, { transform: "none", opacity: 1 }];
    return el.animate(rueckwaerts ? bilder.reverse() : bilder, { duration: ZOOM_MS, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
  };

  useLayoutEffect(() => void zoom(false), []);

  const schliesse = () => {
    const a = zoom(true);
    if (a) a.onfinish = zu;
    else zu();
  };

  useEffect(() => {
    const taste = (e: KeyboardEvent) => e.key === "Escape" && schliesse();
    document.addEventListener("keydown", taste);
    return () => document.removeEventListener("keydown", taste);
  });

  return (
    <div ref={wurzel} className="latex-platz" role="region" aria-label={`LaTeX ${titel}`}>
      <header className="latex-platz-kopf">
        <button type="button" onClick={schliesse}>
          <SymbolBild name="zurueck" />
          Whiteboard
        </button>
        <span className="latex-platz-titel">{titel}</span>
        <span className="latex-platz-status">{status}</span>
        {einstellungen}
        {whiteboard && (
          <button type="button" aria-pressed={daneben} onClick={() => setDaneben((d) => !d)} title="Das Whiteboard klein links daneben, Klick darauf zoomt zurück">
            Whiteboard daneben
          </button>
        )}
      </header>
      <div className={`latex-platz-teile${daneben ? " mit-brett" : ""}`}>
        {daneben && (
          <button type="button" className="latex-brett" onClick={schliesse} aria-label="Zurück aufs Whiteboard">
            {whiteboard}
          </button>
        )}
        <div className="latex-links">
          <LatexQuelle quelle={quelle} aendern={aendern} marken={marken} />
          {fehler}
        </div>
        <div className="latex-vorschau">{vorschau}</div>
      </div>
    </div>
  );
}
