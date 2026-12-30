import "katex/dist/katex.min.css";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { Facet, Prec, RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
import { alsDataUrl, dateiname, istAnhangPfad, tinte, type BildLader } from "../../bild/bild";
import { bildKlasse } from "../../bild/BildDialog";
import { linkZiel } from "../../markdown/link-ziel";
import { renderFormel } from "../../markdown/render";
import { formelVonKnoten, type FormelOrt } from "./mathe";

/**
 * Live preview, as in Obsidian: the page reads like the finished text, and only the lines the
 * cursor (or a selection) touches show their source. Formulas become KaTeX, `[[…|Titel]]`
 * becomes its title, the marks of headings, emphasis, quotes, lists and inline code step back.
 *
 * Line by line on purpose: the cursor never stands inside a replaced range, so arrow keys,
 * clicks, undo and selections work on plain text and need no special cases. A formula over
 * several lines shows its source as soon as one of its lines is touched.
 */

export interface LiveOptionen {
  /** The title of a link target, for `[[id]]` without a title of its own. */
  titelVon: (id: string) => string | undefined;
  /** A click on a link in the text; `ziel` is the ID as in the reading view. */
  onLink: (ziel: string) => void;
  /** Optional vault image loader (`anhang/…`); without it image Markdown stays plain text. */
  bildLader?: BildLader;
}

const OHNE: LiveOptionen = { titelVon: () => undefined, onLink: () => {} };

export const liveOptionen = Facet.define<LiveOptionen, LiveOptionen>({ combine: (w) => w[0] ?? OHNE });

/** The titles behind `titelVon` have changed: links are drawn again. */
export const titelNeu = StateEffect.define<null>();

/** The editor gained (`true`) or lost the focus. */
export const fokusWechsel = StateEffect.define<boolean>();

/**
 * Whether the writer is in the text. Without the focus no line shows its source, the page reads
 * as finished (Esc, a click beside it). Starts `true` so a bare state (tests) behaves as before;
 * the editor sets it from the real focus (`liveVorschau`).
 */
export const schreibtFeld = StateField.define<boolean>({
  create: () => true,
  update: (v, tr) => tr.effects.reduce((w, e) => (e.is(fokusWechsel) ? e.value : w), v),
});

/** Same rules as the reader (`markdown/render.ts`). */
const VERWEIS = /\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g;
const BILD = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
const MARKIERT = /==(?![\s=])((?:[^=\n]|=(?!=))+?)(?<!\s)==(?!=)/g;
const CODE = new Set(["InlineCode", "FencedCode", "CodeBlock"]);

class AnhangBild extends WidgetType {
  constructor(
    readonly pfad: string,
    readonly alt: string,
    readonly block: boolean,
    readonly lader: BildLader,
  ) {
    super();
  }
  eq(o: AnhangBild) {
    return o.pfad === this.pfad && o.alt === this.alt && o.block === this.block && o.lader === this.lader;
  }
  toDOM(view: EditorView) {
    const el: HTMLElement = document.createElement(this.block ? "div" : "span");
    el.className = "cm-notiz-bild";
    const img = document.createElement("img");
    img.className = `anhang-img ${bildKlasse(this.pfad)}`;
    img.alt = this.alt || dateiname(this.pfad);
    el.append(img);
    this.lader(this.pfad).then(
      (bytes) => {
        img.src = alsDataUrl(bytes, this.pfad, tinte());
      },
      () => {
        const hinweis = document.createElement("span");
        hinweis.className = "gedaempft";
        hinweis.textContent = `Bild nicht gefunden: ${this.pfad}`;
        el.replaceChildren(hinweis);
      },
    );
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      view.dispatch({
        selection: { anchor: view.posAtDOM(el) },
        effects: fokusWechsel.of(true),
        userEvent: "select.pointer",
      });
      view.focus();
    });
    return el;
  }
  get estimatedHeight() {
    return this.block ? 180 : -1;
  }
  ignoreEvent() {
    return true;
  }
}

class FormelBild extends WidgetType {
  constructor(
    readonly quelle: string,
    readonly anzeige: boolean,
    readonly block: boolean,
    /** Where a click puts the cursor, from the start of the replaced range: at the source. */
    readonly hinein: number,
  ) {
    super();
  }
  eq(o: FormelBild) {
    return o.quelle === this.quelle && o.anzeige === this.anzeige && o.block === this.block && o.hinein === this.hinein;
  }
  toDOM(view: EditorView) {
    const el: HTMLElement = document.createElement(this.block ? "div" : "span");
    el.className = this.block ? "cm-formel-block" : "cm-formel-bild";
    // renderFormel escapes what KaTeX does not understand, as in the reading view.
    el.innerHTML = renderFormel(this.quelle, this.anzeige);
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || view.state.readOnly) return;
      e.preventDefault();
      // With the focus effect: the source must show even where the focus event comes late.
      view.dispatch({
        selection: { anchor: view.posAtDOM(el) + this.hinein },
        effects: fokusWechsel.of(true),
        userEvent: "select.pointer",
      });
      view.focus();
    });
    return el;
  }
  get estimatedHeight() {
    return this.block ? 56 : -1;
  }
  ignoreEvent() {
    return true;
  }
}

class VerweisBild extends WidgetType {
  constructor(
    readonly ziel: string,
    readonly text: string,
  ) {
    super();
  }
  eq(o: VerweisBild) {
    return o.ziel === this.ziel && o.text === this.text;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-verweis";
    el.textContent = this.text;
    el.setAttribute("role", "link");
    el.tabIndex = 0;
    el.dataset.id = this.ziel;
    // The click follows the link; the cursor gets in with the arrow keys (Ctrl+Enter follows too).
    el.addEventListener("mousedown", (e) => e.preventDefault());
    const folge = (e: Event) => {
      e.preventDefault();
      view.state.facet(liveOptionen).onLink(this.ziel);
    };
    el.addEventListener("click", folge);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") folge(e);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class Punkt extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-listenpunkt";
    el.textContent = "•";
    return el;
  }
}

const versteckt = Decoration.replace({});
const punkt = Decoration.replace({ widget: new Punkt() });
const markiert = Decoration.mark({ class: "cm-markiert" });

/** The lines the selection touches: they show their source, while the writer is in the text. */
function aktiveZeilen(state: EditorState): Set<number> {
  const zeilen = new Set<number>();
  if (state.field(schreibtFeld, false) === false) return zeilen;
  for (const r of state.selection.ranges) {
    const bis = state.doc.lineAt(r.to).number;
    for (let n = state.doc.lineAt(r.from).number; n <= bis; n++) zeilen.add(n);
  }
  return zeilen;
}

function schluessel(state: EditorState): string {
  return [...aktiveZeilen(state)].join(",");
}

export interface LiveStand {
  deko: DecorationSet;
  /** Only what is replaced. Not atomic on purpose: arrow keys must reach a formula block, and
   * entering a line shows its source anyway, so the cursor never stands inside a replacement. */
  ersetzt: RangeSet<Decoration>;
}

/** What the page looks like for this state. Exported for tests; the editor uses `liveVorschau`. */
export function liveStand(state: EditorState): LiveStand {
  const optionen = state.facet(liveOptionen);
  const aktiv = aktiveZeilen(state);
  const doc = state.doc;
  const frei = (von: number, bis: number) => {
    const ende = doc.lineAt(bis).number;
    for (let n = doc.lineAt(von).number; n <= ende; n++) if (aktiv.has(n)) return false;
    return true;
  };
  const deko: Range<Decoration>[] = [];
  const ersetzt: Range<Decoration>[] = [];
  const ersetze = (von: number, bis: number, d: Decoration) => {
    const r = d.range(von, bis);
    deko.push(r);
    ersetzt.push(r);
  };
  const zeile = (pos: number, klasse: string) => deko.push(Decoration.line({ class: klasse }).range(doc.lineAt(pos).from));
  // The lines in source get a quiet ground, so the eye sees where it writes; no own font, no jump.
  for (const n of aktiv) zeile(doc.line(n).from, "cm-quelle");
  // Code and formulas: nothing inside is a link, a highlight or emphasis.
  const gesperrt: [number, number][] = [];
  const inGesperrt = (von: number, bis: number) => gesperrt.some(([a, b]) => von < b && bis > a);

  const baum = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);

  baum.iterate({
    enter: (n) => {
      const ort = formelVonKnoten(state, n.name, n.from, n.to);
      if (ort) {
        gesperrt.push([n.from, n.to]);
        formel(ort);
        return false;
      }
      if (!CODE.has(n.name)) return;
      gesperrt.push([n.from, n.to]);
      if (n.name !== "InlineCode") {
        for (let p = n.from; p <= n.to; p = doc.lineAt(p).to + 1) zeile(p, "cm-codeblock");
      } else if (frei(n.from, n.to)) {
        for (const m of n.node.getChildren("CodeMark")) ersetze(m.from, m.to, versteckt);
      }
      return false;
    },
  });

  function formel(ort: FormelOrt) {
    const quelle = state.sliceDoc(ort.innenVon, ort.innenBis).trim();
    if (!ort.geschlossen || !quelle || !frei(ort.von, ort.bis)) return;
    const vonZeile = doc.lineAt(ort.von);
    const bisZeile = doc.lineAt(ort.bis);
    // A block of its own lines becomes a block; inside a quote or a sentence it stays in the line.
    const block =
      ort.art === "block" &&
      state.sliceDoc(vonZeile.from, ort.von).trim() === "" &&
      state.sliceDoc(ort.bis, bisZeile.to).trim() === "";
    const von = block ? vonZeile.from : ort.von;
    const roh = state.sliceDoc(ort.innenVon, ort.innenBis);
    const hinein = ort.innenVon + (roh.length - roh.trimStart().length) - von;
    const bild = new FormelBild(quelle, ort.art !== "inline", block, hinein);
    ersetze(von, block ? bisZeile.to : ort.bis, Decoration.replace({ widget: bild, block }));
  }

  const text = doc.toString();
  if (optionen.bildLader) {
    for (const m of text.matchAll(BILD)) {
      const von = m.index;
      const bis = von + m[0].length;
      const pfad = m[2].trim();
      if (inGesperrt(von, bis) || !frei(von, bis) || !istAnhangPfad(pfad)) continue;
      const vonZeile = doc.lineAt(von);
      const bisZeile = doc.lineAt(bis);
      const block =
        state.sliceDoc(vonZeile.from, von).trim() === "" &&
        state.sliceDoc(bis, bisZeile.to).trim() === "";
      const widget = new AnhangBild(pfad, m[1], block, optionen.bildLader);
      ersetze(block ? vonZeile.from : von, block ? bisZeile.to : bis, Decoration.replace({ widget, block }));
      gesperrt.push([von, bis]);
    }
  }
  const links: [number, number][] = [];
  for (const m of text.matchAll(VERWEIS)) {
    const von = m.index;
    const bis = von + m[0].length;
    if (inGesperrt(von, bis) || !frei(von, bis)) continue;
    const ziel = linkZiel(m[1]) ?? m[1].trim();
    const titel = m[2]?.trim() || optionen.titelVon(ziel) || ziel;
    ersetze(von, bis, Decoration.replace({ widget: new VerweisBild(ziel, titel) }));
    links.push([von, bis]);
  }
  const inLink = (von: number, bis: number) => links.some(([a, b]) => von < b && bis > a);
  for (const m of text.matchAll(MARKIERT)) {
    const von = m.index;
    const bis = von + m[0].length;
    if (inGesperrt(von, bis) || inLink(von, bis)) continue;
    deko.push(markiert.range(von + 2, bis - 2));
    if (frei(von, bis)) {
      ersetze(von, von + 2, versteckt);
      ersetze(bis - 2, bis, versteckt);
    }
  }

  const marke = (m: { from: number; to: number }, mitLeerzeichen: boolean) => {
    if (inGesperrt(m.from, m.to) || inLink(m.from, m.to)) return;
    const bis = mitLeerzeichen && state.sliceDoc(m.to, m.to + 1) === " " ? m.to + 1 : m.to;
    ersetze(m.from, bis, versteckt);
  };

  baum.iterate({
    enter: (n) => {
      if (CODE.has(n.name) || formelVonKnoten(state, n.name, n.from, n.to)) return false;
      const atx = /^ATXHeading([1-6])$/.exec(n.name);
      if (atx) {
        zeile(n.from, `cm-h cm-h${atx[1]}`);
        if (frei(n.from, n.to)) for (const m of n.node.getChildren("HeaderMark")) marke(m, true);
        return;
      }
      const setext = /^SetextHeading([12])$/.exec(n.name);
      if (setext) {
        const marken = n.node.getChildren("HeaderMark");
        const unter = marken[marken.length - 1];
        // Short `-`/`--`/`=`/`==` underlines are almost always a bullet list or equation being typed.
        if (!unter || unter.to - unter.from < 3) return;
        const start = doc.lineAt(n.from).number;
        const ende = doc.lineAt(unter.from).number - 1;
        for (let nr = start; nr <= ende; nr++) {
          zeile(doc.line(nr).from, nr === start ? `cm-h cm-h${setext[1]}` : `cm-h cm-h${setext[1]} cm-h-fort`);
        }
        if (frei(n.from, n.to)) for (const m of marken) marke(m, true);
        return;
      }
      switch (n.name) {
        case "EmphasisMark":
        case "StrikethroughMark": {
          const eltern = n.node.parent ?? n.node;
          if (frei(eltern.from, eltern.to)) marke(n.node, false);
          return;
        }
        case "QuoteMark":
          zeile(n.from, "cm-zitat");
          if (frei(n.from, n.to)) marke(n.node, true);
          return;
        case "ListMark":
          if (n.node.parent?.parent?.name === "BulletList" && frei(n.from, n.to) && !inGesperrt(n.from, n.to)) {
            ersetze(n.from, n.to, punkt);
          }
          return;
        case "HorizontalRule":
          zeile(n.from, "cm-trenner");
          if (frei(n.from, n.to)) ersetze(n.from, n.to, versteckt);
          return;
      }
    },
  });

  return { deko: Decoration.set(deko, true), ersetzt: Decoration.set(ersetzt, true) };
}

export const liveFeld = StateField.define<LiveStand>({
  create: liveStand,
  update(v, tr) {
    const neu =
      tr.docChanged ||
      tr.effects.some((e) => e.is(titelNeu) || e.is(fokusWechsel)) ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      (tr.selection !== undefined && schluessel(tr.state) !== schluessel(tr.startState));
    return neu ? liveStand(tr.state) : v;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deko),
  ],
});

/** The link the cursor stands on, for Ctrl+Enter. */
export function verweisAn(state: EditorState, pos: number): string | null {
  const z = state.doc.lineAt(pos);
  for (const m of z.text.matchAll(VERWEIS)) {
    const von = z.from + m.index;
    if (von <= pos && pos <= von + m[0].length) return linkZiel(m[1]) ?? m[1].trim();
  }
  return null;
}

/**
 * Up and down step into a formula block instead of over it: CodeMirror moves past a block
 * widget, but the block is text like any other line. The cursor lands on its `$$` line, which
 * shows the source.
 */
function inFormelBlock(view: EditorView, vorwaerts: boolean): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty || view.state.selection.ranges.length > 1) return false;
  const zeile = view.state.doc.lineAt(sel.head);
  const ziel = view.moveVertically(sel, vorwaerts).head;
  const [von, bis] = vorwaerts ? [zeile.to, ziel] : [ziel, zeile.from];
  let block: { from: number; to: number } | null = null;
  view.state.field(liveFeld).ersetzt.between(von, bis, (from, to, d) => {
    if (!d.spec.block || from < von || to > bis) return;
    // Upwards the nearest block is the last one, downwards the first.
    if (!block || !vorwaerts) block = { from, to };
  });
  if (!block) return false;
  const { from, to } = block;
  const pos = vorwaerts ? from : view.state.doc.lineAt(to).from;
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: "select" });
  return true;
}

const tasten = Prec.high(
  keymap.of([
    {
      key: "Mod-Enter",
      run: (view) => {
        const ziel = verweisAn(view.state, view.state.selection.main.head);
        if (ziel === null) return false;
        view.state.facet(liveOptionen).onLink(ziel);
        return true;
      },
    },
    { key: "ArrowDown", run: (view) => inFormelBlock(view, true) },
    { key: "ArrowUp", run: (view) => inFormelBlock(view, false) },
  ]),
);

/** The live preview; switched off, the page shows its plain source ("Quelltext"). */
export function liveVorschau(): Extension {
  return [
    // A new editor has no focus yet: the page opens as finished text.
    schreibtFeld.init(() => false),
    EditorView.focusChangeEffect.of((_s, fokus) => fokusWechsel.of(fokus)),
    liveFeld,
    tasten,
  ];
}
