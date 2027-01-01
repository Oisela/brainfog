import { useEffect, useImperativeHandle, useRef, type RefObject } from "react";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Annotation, Compartment, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  keymap,
  placeholder,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import type { VerweisZiel } from "../api";
import type { BildLader } from "../bild/bild";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { registriereAuswahlAktionen } from "../feedback/auswahl-aktionen";
import { mitAbstand } from "../sprache/einfuegen";
import { aussehen } from "./editor/aussehen";
import { formelPopup } from "./editor/formel-popup";
import { liveOptionen, liveVorschau, titelNeu } from "./editor/live-vorschau";
import { matheSyntax } from "./editor/mathe";
import { snippets } from "./editor/snippet-motor";
import { artWort, offenerVerweis, verweisText, vorschlaege, zielVon } from "./verweise";

/** What the page can do with the editor from outside. */
export interface EditorGriff {
  /** Replaces the text as one step of the history, so Ctrl+Z brings the old one back. */
  setzeText: (text: string) => void;
  /**
   * The file changed outside the app and is taken over: only the part that differs is replaced,
   * so the cursor stays where it was. Not reported through `onAendern`, it is no edit to save.
   */
  neuLaden: (text: string) => void;
  fokus: () => void;
  /** Puts dictated words at the cursor, as one step of the history. */
  einfuegen: (text: string) => void;
  /** The editor as an element, to tell whether the focus is in it. */
  wurzel: () => Element | null;
  /** The CodeMirror view itself, for extensions that dispatch their own effects. */
  ansicht: () => EditorView | null;
  /** Puts the cursor at the start of line `zeile` (from 1) and that line at the top of the page. */
  zuZeile: (zeile: number) => void;
}

interface Props {
  anfang: string;
  eigeneId: string;
  bereich: string;
  /** Read at each `[[` and for link titles: the targets arrive after the editor has started. */
  ziele: () => readonly VerweisZiel[];
  /** Change it when the targets behind `ziele` change: the links in the text draw again. */
  zieleStand?: unknown;
  onAendern: (text: string) => void;
  onSpeichern: () => void;
  /** How far down the text is scrolled, 0 to 1. */
  onScroll?: (anteil: number) => void;
  /** A click on a `[[…]]` link in the text (or Ctrl+Enter on it); `ziel` is its ID. */
  onLink?: (ziel: string) => void;
  /** Optional vault image loader for `![alt](anhang/…)` previews. */
  bildLader?: BildLader;
  /** The plain source instead of the live preview. */
  quelltext?: boolean;
  /**
   * More CodeMirror extensions, e.g. suggestions and comments by Claude. They can be changed at
   * any time; pass a stable array (`useMemo`), each new array reconfigures the editor.
   */
  erweiterungen?: readonly Extension[];
  /** When set, the host controls editing and focuses the editor when it starts. */
  bearbeitet?: boolean;
  /** Opens a margin comment for the current selection from the floating selection toolbar. */
  onKommentieren?: () => void;
  griff: RefObject<EditorGriff | null>;
}

/** Marks a change the editor did not make itself (the file changed outside the app). */
const vonAussen = Annotation.define<boolean>();

// How far back an open `[[` is looked for; a link title is never longer than a line.
const SUCHE_ZEICHEN = 120;

function verweisQuelle(ziele: () => readonly VerweisZiel[], eigeneId: string) {
  const ergebnis = (ctx: CompletionContext): CompletionResult | null => {
    const start = Math.max(0, ctx.pos - SUCHE_ZEICHEN);
    const vor = ctx.state.sliceDoc(start, ctx.pos);
    const offen = offenerVerweis(vor);
    if (offen === null) return null;
    const from = start + offen;
    const suche = vor.slice(offen);
    const options: Completion[] = vorschlaege(ziele(), suche, eigeneId).map((z) => ({
      label: z.titel || z.id,
      detail: artWort(z.art),
      apply: (view) => {
        // Re-read from `[[` to the current cursor so characters typed after the menu opened are replaced too.
        const pos = view.state.selection.main.head;
        const ab = Math.max(0, pos - SUCHE_ZEICHEN);
        const startOffen = offenerVerweis(view.state.sliceDoc(ab, pos));
        if (startOffen === null) return;
        const von = ab + startOffen;
        // Auto-closing has left `]]` behind the cursor: the link replaces them.
        const zu = view.state.sliceDoc(pos, pos + 2) === "]]" ? pos + 2 : pos;
        const einfuegen = verweisText(z);
        view.dispatch({
          changes: { from: von - 2, to: zu, insert: einfuegen },
          selection: { anchor: von - 2 + einfuegen.length },
        });
      },
    }));
    // Keep the menu live across fast keystrokes without letting CodeMirror invalidate or re-sort it.
    return {
      from,
      options,
      filter: false,
      update: (_c, _von, _bis, neu) => ergebnis(neu) ?? { from: neu.pos, options: [] },
    };
  };
  return ergebnis;
}

// The target of a link, with its slug and path: nobody reads it, it steps back behind the title.
const ZIEL = /\[\[(?:[^\]|\n]*\/)?[0-9A-Za-z]{26}(?:-[^\]|\n]*)?\|?/g;
const zielMarke = Decoration.mark({ class: "cm-verweis-ziel" });

function zieleIn(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const m of view.state.doc.toString().matchAll(ZIEL)) b.add(m.index, m.index + m[0].length, zielMarke);
  return b.finish();
}

/** In the source of a link the ID steps back behind the title. */
const linkZiele = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = zieleIn(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.decorations = zieleIn(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

/** The changed middle of two texts: what `neuLaden` replaces. */
export function unterschied(alt: string, neu: string): { from: number; to: number; insert: string } {
  let vorne = 0;
  const max = Math.min(alt.length, neu.length);
  while (vorne < max && alt[vorne] === neu[vorne]) vorne++;
  let hinten = 0;
  while (hinten < max - vorne && alt[alt.length - 1 - hinten] === neu[neu.length - 1 - hinten]) hinten++;
  return { from: vorne, to: alt.length - hinten, insert: neu.slice(vorne, neu.length - hinten) };
}

/**
 * The text of a page: CodeMirror 6 with Markdown, a live preview (formulas, links, headings as
 * they will look, the cursor's lines as source), snippets in formulas and `[[` suggesting targets.
 */
export default function SeitenEditor({
  anfang,
  eigeneId,
  bereich,
  ziele,
  zieleStand,
  onAendern,
  onSpeichern,
  onScroll,
  onLink,
  bildLader,
  quelltext = false,
  erweiterungen,
  bearbeitet,
  onKommentieren,
  griff,
}: Props) {
  const wurzel = useRef<HTMLDivElement>(null);
  const ansicht = useRef<EditorView | null>(null);
  // The editor lives as long as the page; callbacks must not rebuild it (undo history, cursor).
  const rueck = useRef({ ziele, onAendern, onSpeichern, onScroll, onLink, onKommentieren });
  rueck.current = { ziele, onAendern, onSpeichern, onScroll, onLink, onKommentieren };
  const optionen = useRef(new Compartment());
  const bildLaderGesetzt = useRef(bildLader);
  const live = useRef(new Compartment());
  const zusatz = useRef(new Compartment());
  const bearbeiten = useRef(new Compartment());

  useEffect(() => {
    const titel = (id: string) => zielVon(rueck.current.ziele(), id)?.titel;
    const view = new EditorView({
      parent: wurzel.current!,
      state: EditorState.create({
        doc: anfang,
        extensions: [
          history(),
          bearbeiten.current.of([]),
          drawSelection(),
          EditorState.allowMultipleSelections.of(true),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": bereich, spellcheck: "true", lang: leseAppSprache() }),
          placeholder(
            uebersetze(
              leseAppSprache(),
              "Schreib los. Formeln mit $…$, Links mit [[",
              "Start writing. Formulas with $…$, links with [[",
            ),
          ),
          markdown({ base: markdownLanguage, extensions: matheSyntax }),
          // Only brackets that belong to links and LaTeX: quotes would get in the way of German text.
          markdownLanguage.data.of({ closeBrackets: { brackets: ["(", "[", "{", "$"] } }),
          closeBrackets(),
          optionen.current.of(
            liveOptionen.of({
              titelVon: titel,
              onLink: (ziel) => rueck.current.onLink?.(ziel),
              bildLader,
            }),
          ),
          live.current.of(quelltext ? [] : liveVorschau()),
          formelPopup,
          snippets(),
          linkZiele,
          autocompletion({
            override: [verweisQuelle(() => rueck.current.ziele(), eigeneId)],
            icons: false,
          }),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                rueck.current.onSpeichern();
                return true;
              },
            },
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            // Align Windows redo with verlaufKuerzel and kuerzel.json (historyKeymap only binds linux/mac).
            { win: "Ctrl-Shift-z", run: redo, preventDefault: true },
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(vonAussen))) {
              rueck.current.onAendern(u.state.doc.toString());
            }
          }),
          EditorView.domEventHandlers({
            scroll: (_e, v) => {
              const s = v.scrollDOM;
              const weg = s.scrollHeight - s.clientHeight;
              if (weg > 0) rueck.current.onScroll?.(s.scrollTop / weg);
            },
          }),
          aussehen(),
          zusatz.current.of(erweiterungen ?? []),
        ],
      }),
    });
    ansicht.current = view;
    const abAktionen = registriereAuswahlAktionen(view.dom, {
      markiere: () => {
        if (view.state.readOnly) return;
        const { from, to } = view.state.selection.main;
        if (from === to) return;
        const davor = from >= 2 && view.state.sliceDoc(from - 2, from) === "==";
        const danach = view.state.sliceDoc(to, to + 2) === "==";
        if (davor && danach) {
          view.dispatch({
            changes: [
              { from: from - 2, to: from, insert: "" },
              { from: to, to: to + 2, insert: "" },
            ],
            selection: { anchor: from - 2, head: to - 2 },
          });
        } else {
          const text = view.state.sliceDoc(from, to);
          view.dispatch({
            changes: { from, to, insert: `==${text}==` },
            selection: { anchor: from + 2, head: to + 2 },
          });
        }
        view.focus();
      },
      notiz: () => {
        if (view.state.readOnly) return;
        const { to } = view.state.selection.main;
        const zeile = view.state.doc.lineAt(to);
        const einsatz = "\n> ";
        view.dispatch({
          changes: { from: zeile.to, to: zeile.to, insert: einsatz },
          selection: { anchor: zeile.to + einsatz.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      kommentieren: onKommentieren ? () => rueck.current.onKommentieren?.() : undefined,
    });
    return () => {
      abAktionen();
      ansicht.current = null;
      view.destroy();
    };
    // Set once: a new page is a new component (`key` in Notizen).
  }, []);

  useEffect(() => {
    ansicht.current?.dispatch({ effects: live.current.reconfigure(quelltext ? [] : liveVorschau()) });
  }, [quelltext]);

  useEffect(() => {
    ansicht.current?.dispatch({ effects: zusatz.current.reconfigure(erweiterungen ?? []) });
  }, [erweiterungen]);

  useEffect(() => {
    ansicht.current?.dispatch({ effects: titelNeu.of(null) });
  }, [zieleStand]);

  useEffect(() => {
    if (bildLaderGesetzt.current === bildLader) return;
    bildLaderGesetzt.current = bildLader;
    ansicht.current?.dispatch({
      effects: [
        optionen.current.reconfigure(
          liveOptionen.of({
            titelVon: (id) => zielVon(rueck.current.ziele(), id)?.titel,
            onLink: (ziel) => rueck.current.onLink?.(ziel),
            bildLader,
          }),
        ),
        titelNeu.of(null),
      ],
    });
  }, [bildLader]);

  useEffect(() => {
    const view = ansicht.current;
    if (!view || bearbeitet === undefined) return;
    if (!bearbeitet && view.hasFocus) view.contentDOM.blur();
    view.dispatch({ effects: bearbeiten.current.reconfigure([
      EditorState.readOnly.of(!bearbeitet),
      EditorView.editable.of(bearbeitet),
    ]) });
    if (bearbeitet) view.focus();
  }, [bearbeitet]);

  useImperativeHandle(griff, () => ({
    setzeText: (text) => {
      const v = ansicht.current;
      v?.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    },
    neuLaden: (text) => {
      const v = ansicht.current;
      if (!v) return;
      // Its own step of the history: Ctrl+Z brings back the text as it was before.
      v.dispatch({
        changes: unterschied(v.state.doc.toString(), text),
        annotations: [vonAussen.of(true), isolateHistory.of("full")],
      });
    },
    fokus: () => ansicht.current?.focus(),
    einfuegen: (text) => {
      const v = ansicht.current;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      const einsatz = mitAbstand(v.state.sliceDoc(Math.max(0, from - 1), from), text, v.state.sliceDoc(to, to + 1));
      v.dispatch({
        changes: { from, to, insert: einsatz },
        selection: { anchor: from + einsatz.length },
        scrollIntoView: true,
      });
      v.focus();
    },
    wurzel: () => wurzel.current,
    ansicht: () => ansicht.current,
    zuZeile: (zeile) => {
      const v = ansicht.current;
      if (!v) return;
      const { from } = v.state.doc.line(Math.min(Math.max(1, zeile), v.state.doc.lines));
      v.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 48 }) });
      v.focus();
    },
  }));

  return <div className="notiz-editor" data-testid="notiz-editor" ref={wurzel} />;
}
