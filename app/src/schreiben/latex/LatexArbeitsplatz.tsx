import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { autocompletion, completionStatus, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Compartment, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { SymbolBild } from "../../design/SymbolBild";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import type { WerteMakro } from "./plotDaten";
import "../schreiben.css";
import "./latex.css";

/** How long the zoom between card and workplace takes; short, so it never feels slow. */
const ZOOM_MS = 220;

export interface LatexProjektDatei {
  /** Relative path with optional folder, e.g. `main.tex` or `kapitel/01-gauss.tex`. */
  pfad: string;
  inhalt: string;
}

export interface LatexKarteProps {
  titel: string;
  /** The first page of the compiled PDF, drawn small. */
  seite: ReactNode;
  stand: string;
  oeffne: (von: DOMRect) => void;
}

/** A LaTeX project as a card on the whiteboard: its PDF's first page; a click zooms into the workplace. */
export function LatexKarte({ titel, seite, stand, oeffne }: LatexKarteProps) {
  const [sprache] = useAppSprache();
  const karte = useRef<HTMLButtonElement>(null);
  return (
    <button
      type="button"
      ref={karte}
      className="latex-karte"
      aria-label={uebersetze(sprache, `${titel} öffnen`, `Open ${titel}`)}
      onClick={() => {
        if (karte.current) oeffne(karte.current.getBoundingClientRect());
      }}
    >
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
  /** Optional multi-file project tree with folders (Overleaf-style). */
  dateien?: LatexProjektDatei[];
  aktiveDatei?: string;
  onDateiWaehlen?: (pfad: string) => void;
  onDateiNeu?: (pfad: string) => void;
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

/** Built-in LaTeX command & environment completions triggered on `\`. */
const LATEX_BEFEHLE: readonly Completion[] = [
  { label: "\\frac", apply: "\\frac{a}{b}", detail: "Bruch", type: "function" },
  { label: "\\dfrac", apply: "\\dfrac{a}{b}", detail: "Großer Bruch", type: "function" },
  { label: "\\oint", apply: "\\oint_{\\partial V} \\vec E \\cdot \\mathrm{d}\\vec A", detail: "Ringintegral", type: "function" },
  { label: "\\int", apply: "\\int_{a}^{b} f(x)\\,\\mathrm{d}x", detail: "Integral", type: "function" },
  { label: "\\sum", apply: "\\sum_{i=1}^{n} ", detail: "Summe", type: "function" },
  { label: "\\vec", apply: "\\vec{E}", detail: "Vektorpfeil", type: "function" },
  { label: "\\mathrm", apply: "\\mathrm{d}", detail: "Aufrecht (d)", type: "function" },
  { label: "\\varepsilon_0", detail: "Feldkonstante", type: "constant" },
  { label: "\\varphi", detail: "Potential φ", type: "constant" },
  { label: "\\rho", detail: "Ladungsdichte ρ", type: "constant" },
  { label: "\\pi", detail: "Kreiszahl π", type: "constant" },
  { label: "\\propto", detail: "proportional ∝", type: "operator" },
  { label: "\\cdot", detail: "Malpunkt ·", type: "operator" },
  { label: "\\partial", detail: "partiell ∂", type: "operator" },
  { label: "\\nabla", detail: "Nabla ∇", type: "operator" },
  { label: "\\begin{align}", apply: "\\begin{align}\n  &= \n\\end{align}", detail: "Align-Umgebung", type: "keyword" },
  { label: "\\begin{equation}", apply: "\\begin{equation}\n  \n\\end{equation}", detail: "Gleichung", type: "keyword" },
  { label: "\\begin{itemize}", apply: "\\begin{itemize}\n  \\item \n\\end{itemize}", detail: "Aufzählung", type: "keyword" },
  { label: "\\begin{figure}", apply: "\\begin{figure}[h]\n  \\centering\n  \\caption{}\n\\end{figure}", detail: "Abbildung", type: "keyword" },
  { label: "\\section", apply: "\\section{}", detail: "Abschnitt", type: "keyword" },
  { label: "\\subsection", apply: "\\subsection{}", detail: "Unterabschnitt", type: "keyword" },
  { label: "\\input", apply: "\\input{kapitel/}", detail: "Datei einbinden", type: "keyword" },
  { label: "\\label", apply: "\\label{eq:}", detail: "Sprungmarke", type: "keyword" },
  { label: "\\ref", apply: "\\ref{eq:}", detail: "Verweis", type: "keyword" },
  { label: "\\cite", apply: "\\cite{}", detail: "Literaturverweis", type: "keyword" },
  { label: "\\textbf", apply: "\\textbf{}", detail: "Fett", type: "keyword" },
];

export function latexVorschlaege(context: CompletionContext, makros: readonly WerteMakro[] = []) {
  const treffer = context.matchBefore(/\\[a-zA-Z0-9_{}]*/);
  if (!treffer || (treffer.from === treffer.to && !context.explicit)) return null;
  const dynamisch: Completion[] = makros.map((m) => ({
    label: m.befehl,
    apply: m.befehl,
    detail: m.detail,
    type: "variable",
    boost: 2,
  }));
  return { from: treffer.from, options: [...dynamisch, ...LATEX_BEFEHLE], validFor: /^\\[a-zA-Z0-9_{}]*$/ };
}

/** Inserts `text` at the current cursor/selection in a CodeMirror `EditorView` and focuses it. */
export function fuegeInEditorEin(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  const ende = from + text.length;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: ende },
    effects: EditorView.scrollIntoView(ende, { y: "center" }),
  });
  view.focus();
}

/** Lightweight syntax highlighting for LaTeX commands, comments, and math spans without extra deps. */
const latexHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.baue(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.baue(u.view);
    }
    baue(view: EditorView): DecorationSet {
      const b = new RangeSetBuilder<Decoration>();
      const muster = /(%[^\n]*)|(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)|(\\[a-zA-Z]+)/g;
      for (const { from, to } of view.visibleRanges) {
        const text = view.state.doc.sliceString(from, to);
        let m: RegExpExecArray | null;
        muster.lastIndex = 0;
        while ((m = muster.exec(text)) !== null) {
          const start = from + m.index;
          const ende = start + m[0].length;
          const cls = m[1] ? "cm-tex-kommentar" : m[2] ? "cm-tex-mathe" : "cm-tex-befehl";
          b.add(start, ende, Decoration.mark({ class: cls }));
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

const LEERE_MARKEN: LatexMarke[] = [];
const LEERE_ERWEITERUNGEN: Extension[] = [];
const LEERE_MAKROS: readonly WerteMakro[] = [];

function baueMarken(text: string, marken: LatexMarke[]): DecorationSet {
  const stellen = marken
    .filter((m) => m.text.length > 0)
    .map((m) => ({ m, von: text.indexOf(m.text) }))
    .filter(({ von }) => von >= 0)
    .sort((a, b) => a.von - b.von)
    .map(({ m, von }) => Decoration.mark({ class: `schreib-${m.art}`, attributes: { title: m.hinweis } }).range(von, von + m.text.length));
  return Decoration.set(stellen, true);
}

/** The LaTeX source in CodeMirror, with syntax highlighting, `\` autocompletion, and writing coach marks. `erweiterungen`: e.g. the real writing coach (L3), read once on mounting. `folgtQuelle`: sync external `quelle` replacements into the editor without recreating it. */
export function LatexQuelle({
  quelle,
  aendern,
  marken = LEERE_MARKEN,
  erweiterungen = LEERE_ERWEITERUNGEN,
  folgtQuelle = false,
  makros = LEERE_MAKROS,
}: {
  quelle: string;
  aendern: (text: string) => void;
  marken?: LatexMarke[];
  erweiterungen?: Extension[];
  folgtQuelle?: boolean;
  makros?: readonly WerteMakro[];
}) {
  const editor = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const markenFach = useRef(new Compartment());
  const aendernRef = useRef(aendern);
  aendernRef.current = aendern;
  const makrosRef = useRef<readonly WerteMakro[]>(makros);
  makrosRef.current = makros;
  useEffect(() => {
    if (!editor.current) return;
    const view = new EditorView({
      parent: editor.current,
      state: EditorState.create({
        doc: quelle,
        extensions: [
          lineNumbers(),
          history(),
          // Strg+Enter compiles (LatexArbeitsflaeche), so the editor does not take it for a blank line.
          keymap.of([...defaultKeymap.filter((k) => k.key !== "Mod-Enter"), ...historyKeymap]),
          autocompletion({ override: [(ctx) => latexVorschlaege(ctx, makrosRef.current)], activateOnTyping: true }),
          latexHighlight,
          EditorView.lineWrapping,
          markenFach.current.of(EditorView.decorations.of(baueMarken(quelle, marken))),
          EditorView.updateListener.of((u) => u.docChanged && aendernRef.current(u.state.doc.toString())),
          ...erweiterungen,
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
    // Re-initialize only when the caller mounts a different file key.
  }, []);
  useEffect(() => {
    const view = viewRef.current;
    if (!folgtQuelle || !view) return;
    const aktuell = view.state.doc.toString();
    if (aktuell === quelle) return;
    view.dispatch({ changes: { from: 0, to: aktuell.length, insert: quelle } });
  }, [quelle, folgtQuelle]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: markenFach.current.reconfigure(EditorView.decorations.of(baueMarken(view.state.doc.toString(), marken))),
    });
  }, [marken, quelle]);
  return <div className="latex-quelle" ref={editor} onPointerDown={(e) => e.stopPropagation()} />;
}

/** Extracts `\section{...}` and `\subsection{...}` headings for the Overleaf-style outline. */
function gliederungAus(tex: string): { ebene: 1 | 2; titel: string; zeile: number }[] {
  const erg: { ebene: 1 | 2; titel: string; zeile: number }[] = [];
  tex.split("\n").forEach((z, idx) => {
    const m = /\\(sub)?section\*?\{([^}]+)\}/.exec(z);
    if (m) erg.push({ ebene: m[1] ? 2 : 1, titel: m[2], zeile: idx + 1 });
  });
  return erg;
}

/**
 * Overleaf-like workplace: project files & folders on the left, CodeMirror LaTeX editor with
 * `\` autocompletion in the middle, real PDF viewer on the right. Never closes on accidental click!
 */
export function LatexArbeitsplatz({
  titel,
  quelle,
  aendern,
  dateien,
  aktiveDatei,
  onDateiWaehlen,
  onDateiNeu,
  vorschau,
  status,
  von,
  zu,
  whiteboard,
  einstellungen,
  fehler,
  marken,
}: LatexArbeitsplatzProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [daneben, setDaneben] = useState(false);
  const [baumOffen, setBaumOffen] = useState(Boolean(dateien && dateien.length > 0));
  const [neuName, setNeuName] = useState<string | null>(null);
  const [zuOrdner, setZuOrdner] = useState<Set<string>>(() => new Set());
  const wurzel = useRef<HTMLDivElement>(null);

  const zoom = (rueckwaerts: boolean) => {
    const el = wurzel.current;
    if (!el || !von || typeof el.animate !== "function") return undefined;
    const ziel = el.getBoundingClientRect();
    if (!ziel.width || !ziel.height) return undefined;
    const klein = `translate(${von.left - ziel.left}px, ${von.top - ziel.top}px) scale(${von.width / ziel.width}, ${von.height / ziel.height})`;
    const bilder = [
      { transform: klein, opacity: 0.4 },
      { transform: "none", opacity: 1 },
    ];
    return el.animate(rueckwaerts ? bilder.reverse() : bilder, { duration: ZOOM_MS, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
  };

  const zoomAnim = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    zoomAnim.current = zoom(false);
    return () => {
      zoomAnim.current?.cancel();
      zoomAnim.current = undefined;
    };
  }, []);

  const schliesse = () => {
    zoomAnim.current?.cancel();
    const a = zoom(true);
    zoomAnim.current = a;
    if (a) a.onfinish = zu;
    else zu();
  };
  const schliesseRef = useRef(schliesse);
  schliesseRef.current = schliesse;

  // Never close accidentally while typing, adding a file, or while CodeMirror's autocomplete popup is open!
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const aktivEl = document.activeElement;
      if (aktivEl?.closest(".latex-baum-neu")) {
        e.stopPropagation();
        setNeuName(null);
        return;
      }
      if (aktivEl?.closest(".cm-editor")) return;
      const cm = wurzel.current?.querySelector<HTMLElement>(".cm-editor");
      const view = cm ? EditorView.findFromDOM(cm) : null;
      if (view && completionStatus(view.state)) return;
      schliesseRef.current();
    };
    document.addEventListener("keydown", taste);
    return () => document.removeEventListener("keydown", taste);
  }, []);

  const springeZuZeile = (zeile: number) => {
    const cm = wurzel.current?.querySelector<HTMLElement>(".cm-editor");
    const view = cm ? EditorView.findFromDOM(cm) : null;
    if (!view) return;
    const nr = Math.max(1, Math.min(zeile, view.state.doc.lines));
    const line = view.state.doc.line(nr);
    view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    view.focus();
  };

  const ordnerGruppen = useMemo(() => {
    if (!dateien) return [];
    const gruppen = new Map<string, LatexProjektDatei[]>();
    for (const d of dateien) {
      const i = d.pfad.lastIndexOf("/");
      const ordner = i > 0 ? d.pfad.slice(0, i) : "";
      const liste = gruppen.get(ordner) ?? [];
      liste.push(d);
      gruppen.set(ordner, liste);
    }
    return [...gruppen.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  }, [dateien]);

  const gliederung = useMemo(() => gliederungAus(quelle), [quelle]);
  const mitBaum = baumOffen && Boolean(dateien && dateien.length > 0);

  return (
    <div ref={wurzel} className="latex-platz" role="region" aria-label={`LaTeX ${titel}`} onPointerDown={(e) => e.stopPropagation()}>
      <header className="latex-platz-kopf">
        <button type="button" onClick={schliesse}>
          <SymbolBild name="zurueck" />
          Whiteboard
        </button>
        {dateien && dateien.length > 0 && (
          <button type="button" aria-pressed={mitBaum} onClick={() => setBaumOffen((v) => !v)}>
            <SymbolBild name="ordner" /> {tr("Dateien", "Files")} ({dateien.length})
          </button>
        )}
        <span className="latex-platz-titel">{titel}</span>
        <span className="latex-platz-status">{status}</span>
        {einstellungen}
        {whiteboard && (
          <button
            type="button"
            aria-pressed={daneben}
            onClick={() => setDaneben((d) => !d)}
            title={tr(
              "Das Whiteboard klein links daneben, Klick darauf zoomt zurück",
              "Show the whiteboard miniature on the left; click it to zoom back",
            )}
          >
            {tr("Whiteboard daneben", "Whiteboard beside")}
          </button>
        )}
      </header>
      <div className={`latex-platz-teile${daneben ? " mit-brett" : ""}${mitBaum ? " mit-baum" : ""}`}>
        {daneben && (
          <button type="button" className="latex-brett" onClick={schliesse} aria-label={tr("Zurück aufs Whiteboard", "Back to whiteboard")}>
            {whiteboard}
          </button>
        )}
        {mitBaum && (
          <aside className="latex-baum" aria-label={tr("LaTeX-Projektdateien", "LaTeX project files")}>
            <div className="latex-baum-kopf">
              <strong>{tr("Projekt", "Project")}</strong>
              {onDateiNeu && (
                <button type="button" className="latex-baum-plus" onClick={() => setNeuName("kapitel/neu.tex")}>
                  + .tex
                </button>
              )}
            </div>
            {neuName !== null && onDateiNeu && (
              <form
                className="latex-baum-neu"
                onSubmit={(e) => {
                  e.preventDefault();
                  const sauber = neuName.trim();
                  if (sauber) onDateiNeu(sauber);
                  setNeuName(null);
                }}
              >
                <input
                  autoFocus
                  value={neuName}
                  onChange={(e) => setNeuName(e.target.value)}
                  aria-label={tr("Neue LaTeX-Datei", "New LaTeX file")}
                  placeholder={tr("ordner/datei.tex", "folder/file.tex")}
                />
                <button type="submit">OK</button>
              </form>
            )}
            <div className="latex-baum-liste">
              {ordnerGruppen.map(([ordner, liste]) => {
                const offen = !zuOrdner.has(ordner);
                return (
                  <div key={ordner || "__root"} className="latex-baum-gruppe">
                    {ordner && (
                      <button
                        type="button"
                        className="latex-baum-ordner"
                        aria-expanded={offen}
                        onClick={() =>
                          setZuOrdner((alt) => {
                            const neu = new Set(alt);
                            if (neu.has(ordner)) neu.delete(ordner);
                            else neu.add(ordner);
                            return neu;
                          })
                        }
                      >
                        <span>{offen ? "▾" : "▸"}</span> {ordner}/
                      </button>
                    )}
                    {offen &&
                      liste.map((d) => {
                        const name = d.pfad.split("/").pop() ?? d.pfad;
                        return (
                          <button
                            key={d.pfad}
                            type="button"
                            className={`latex-baum-datei${ordner ? " eingerueckt" : ""}${aktiveDatei === d.pfad ? " aktiv" : ""}`}
                            aria-current={aktiveDatei === d.pfad ? "true" : undefined}
                            onClick={() => onDateiWaehlen?.(d.pfad)}
                          >
                            {name}
                          </button>
                        );
                      })}
                  </div>
                );
              })}
            </div>
            {gliederung.length > 0 && (
              <div className="latex-gliederung">
                <strong className="gedaempft klein">{tr("Gliederung", "Outline")}</strong>
                <ul>
                  {gliederung.map((g) => (
                    <li key={`${g.zeile}-${g.titel}`} className={g.ebene === 2 ? "sub" : undefined}>
                      <button type="button" className="latex-baum-datei" onClick={() => springeZuZeile(g.zeile)}>
                        {g.titel} <span className="gedaempft">Z.{g.zeile}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        )}
        <div className="latex-links">
          <div className="latex-editor-hinweis">
            <span className="gedaempft klein">Tipp: Tippe <code>\</code> für LaTeX-Autovervollständigung (z. B. <code>\frac</code>, <code>\oint</code>, <code>\begin</code>)</span>
          </div>
          <LatexQuelle key={aktiveDatei ?? titel} quelle={quelle} aendern={aendern} marken={marken} folgtQuelle />
          {fehler}
        </div>
        <div className="latex-vorschau mit-viewer">{vorschau}</div>
      </div>
    </div>
  );
}
