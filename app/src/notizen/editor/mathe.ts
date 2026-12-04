import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { BlockContext, InlineContext, Line, MarkdownConfig } from "@lezer/markdown";
import { styleTags, Tag } from "@lezer/highlight";

/**
 * Formulas as part of the Markdown syntax tree, by the rules of the reading view
 * (`markdown/render.ts`): `$…$` with no space inside the dollars and no digit after them,
 * `$$…$$` inside a paragraph, and `$$` blocks on lines of their own. Being in the tree, a formula
 * is never code, `*` inside it is never emphasis, and "is the cursor in a formula" is one lookup.
 */

/** Inline `$…$`. */
export const FORMEL = "Formel";
/** `$$…$$` inside a line of text. */
export const FORMEL_ANZEIGE = "FormelAnzeige";
/** `$$` on a line of its own, up to the closing `$$` (or, while typing, up to an empty line). */
export const FORMEL_BLOCK = "FormelBlock";

const FORMEL_KNOTEN = new Set([FORMEL, FORMEL_ANZEIGE, FORMEL_BLOCK]);

/** Formula source has a style of its own: the eye finds the words around it. */
export const formelTag = Tag.define();

const DOLLAR = 36;
const BACKSLASH = 92;

function leer(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function ziffer(c: number): boolean {
  return c >= 48 && c <= 57;
}

/** The first unescaped `$` (or `$$`) at or after `von`, before `bis`; -1 if none. */
function naechsterDollar(cx: InlineContext, von: number, bis: number, doppelt: boolean): number {
  for (let i = von; i < bis; i++) {
    const c = cx.char(i);
    if (c === BACKSLASH) {
      i++;
    } else if (c === DOLLAR && (!doppelt || cx.char(i + 1) === DOLLAR)) {
      return i;
    }
  }
  return -1;
}

function formelInline(cx: InlineContext, next: number, pos: number): number {
  if (next !== DOLLAR) return -1;
  if (cx.char(pos + 1) === DOLLAR) {
    const zu = naechsterDollar(cx, pos + 2, cx.end, true);
    if (zu < 0 || cx.slice(pos + 2, zu).trim() === "") return -1;
    return cx.addElement(cx.elt(FORMEL_ANZEIGE, pos, zu + 2));
  }
  // "kostet $5 und $6": a dollar sign unless a formula can start and end here.
  const erstes = cx.char(pos + 1);
  if (erstes < 0 || leer(erstes)) return -1;
  const zu = naechsterDollar(cx, pos + 1, cx.end, false);
  if (zu < 0 || leer(cx.char(zu - 1)) || ziffer(cx.char(zu + 1))) return -1;
  return cx.addElement(cx.elt(FORMEL, pos, zu + 1));
}

/** Where a line closes a `$$` block: the index of `$$` followed only by space, or -1. */
function schlussIn(text: string, von: number): number {
  const i = text.indexOf("$$", von);
  if (i < 0 || text.slice(i + 2).trim() !== "") return -1;
  return i;
}

function oeffnetBlock(line: Line): boolean {
  return line.indent - line.baseIndent < 4 && line.next === DOLLAR && line.text.charCodeAt(line.pos + 1) === DOLLAR;
}

/** `$$` alone on a line, or a whole `$$…$$` line: the same lines that end a paragraph in the reader. */
function blockZeile(line: Line): boolean {
  if (!oeffnetBlock(line)) return false;
  const rest = line.text.slice(line.pos + 2);
  return rest.trim() === "" || (schlussIn(rest, 0) > 0 && rest.slice(0, schlussIn(rest, 0)).trim() !== "");
}

function formelBlock(cx: BlockContext, line: Line): boolean {
  if (!oeffnetBlock(line)) return false;
  const von = cx.lineStart + line.pos;
  const rest = line.text.slice(line.pos + 2);
  const gleich = schlussIn(rest, 0);
  if (gleich >= 0) {
    // `$$$$` is no formula; `$$x$$ und mehr` is text with a formula in it.
    if (rest.slice(0, gleich).trim() === "") return false;
    const bis = von + 2 + gleich + 2;
    cx.nextLine();
    cx.addElement(cx.elt(FORMEL_BLOCK, von, bis));
    return true;
  }
  // `$$x$$ und mehr` is text with a formula in it. Content may start on the opening line
  // (`$$ a = b` … `$$`), as in the reader.
  if (rest.includes("$$")) return false;
  const marken: typeof line.markers = [];
  let bis = -1;
  // A block in a quote or list ends with it, as fenced code does. `depth` (how many of the
  // enclosing blocks this line continues) is internal in the typings, the parser itself uses it.
  while (cx.nextLine() && (line as unknown as { depth: number }).depth >= cx.depth) {
    for (const m of line.markers) marken.push(m);
    const zu = schlussIn(line.text, line.basePos);
    if (zu >= 0) {
      bis = cx.lineStart + zu + 2;
      cx.nextLine();
      break;
    }
    // Still being typed: an empty line ends it, the rest of the page stays text.
    if (line.text.slice(line.basePos).trim() === "") break;
  }
  cx.addElement(cx.elt(FORMEL_BLOCK, von, bis >= 0 ? bis : cx.prevLineEnd(), marken));
  return true;
}

/** The Markdown extension: give it to `markdown({ extensions })`. */
export const matheSyntax: MarkdownConfig = {
  defineNodes: [{ name: FORMEL }, { name: FORMEL_ANZEIGE }, { name: FORMEL_BLOCK, block: true }],
  parseInline: [{ name: FORMEL, parse: formelInline, before: "Emphasis" }],
  parseBlock: [
    {
      name: FORMEL_BLOCK,
      parse: formelBlock,
      endLeaf: (_cx, line) => blockZeile(line),
      before: "FencedCode",
    },
  ],
  props: [styleTags({ [`${FORMEL} ${FORMEL_ANZEIGE} ${FORMEL_BLOCK}`]: formelTag })],
};

/** A formula in the text, with its delimiters. */
export interface FormelOrt {
  art: "inline" | "anzeige" | "block";
  /** Start of the opening `$`. */
  von: number;
  /** End of the closing `$` (or of the last line, if a block is not closed yet). */
  bis: number;
  /** The source between the delimiters. */
  innenVon: number;
  innenBis: number;
  geschlossen: boolean;
}

/** The formula of a syntax node, `null` for any other node. */
export function formelVonKnoten(state: EditorState, name: string, von: number, bis: number): FormelOrt | null {
  if (!FORMEL_KNOTEN.has(name)) return null;
  if (name === FORMEL) return { art: "inline", von, bis, innenVon: von + 1, innenBis: bis - 1, geschlossen: true };
  if (name === FORMEL_ANZEIGE) return { art: "anzeige", von, bis, innenVon: von + 2, innenBis: bis - 2, geschlossen: true };
  const geschlossen = bis - von >= 4 && state.sliceDoc(bis - 2, bis) === "$$";
  return { art: "block", von, bis, innenVon: von + 2, innenBis: geschlossen ? bis - 2 : bis, geschlossen };
}

/**
 * The formula the position stands in (between its delimiters, both ends included), or `null`.
 * Uses the tree as far as it is parsed; around the cursor it always is.
 */
export function formelAn(state: EditorState, pos: number): FormelOrt | null {
  const baum = syntaxTree(state);
  for (const seite of [-1, 1] as const) {
    for (let n: ReturnType<typeof baum.resolveInner> | null = baum.resolveInner(pos, seite); n; n = n.parent) {
      const ort = formelVonKnoten(state, n.name, n.from, n.to);
      if (ort && ort.innenVon <= pos && pos <= ort.innenBis) return ort;
    }
  }
  return null;
}

/** Math mode: snippets work here. */
export function imMatheModus(state: EditorState, pos: number): boolean {
  return formelAn(state, pos) !== null;
}
