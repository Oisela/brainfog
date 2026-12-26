import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  ChangeSet,
  EditorSelection,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { formelAn } from "./mathe";
import { SNIPPETS, type Modus, type Snippet, type Treffer } from "./snippets";

/** How far back a trigger is looked for; triggers are short, `(a+b)/` is the long kind. */
const VOR_ZEICHEN = 120;

const CODE = new Set(["InlineCode", "FencedCode", "CodeBlock"]);

/** The snippet for the text before the cursor; the longest trigger wins, then the first in the list. */
export function suche(liste: readonly Snippet[], vor: string, modus: Modus, auto: boolean): Treffer | null {
  let best: Treffer | null = null;
  for (const s of liste) {
    if (s.modus !== modus || !!s.auto !== auto) continue;
    const t = treffer(s, vor);
    if (t && (!best || t.laenge > best.laenge)) best = t;
  }
  return best;
}

function treffer(s: Snippet, vor: string): Treffer | null {
  const a = s.ausloeser;
  if (typeof a === "function") return a(vor);
  if (typeof a === "string") {
    if (!vor.endsWith(a)) return null;
    // A word only fires at the start of a word: `dv` not in `pdv`, nor in `\dv`.
    const davor = vor[vor.length - a.length - 1] ?? "";
    if (/^[A-Za-z]/.test(a) && /[A-Za-z\\]/.test(davor)) return null;
    return { laenge: a.length, ersatz: s.ersatz ?? "" };
  }
  const m = a.exec(vor);
  if (!m) return null;
  return { laenge: m[0].length, ersatz: (s.ersatz ?? "").replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? "") };
}

/** A tab stop of the expanded text, as an offset into it. */
interface Marke {
  nr: number;
  pos: number;
}

/**
 * The text of a snippet without its markers, and where the stops are, in the order Tab visits
 * them: `#1`, `#2`, …, `#0` last. Without `#0` the end of the text is the last stop.
 */
export function entfalte(ersatz: string): { text: string; stopps: Marke[] } {
  let text = "";
  const marken: Marke[] = [];
  for (let i = 0; i < ersatz.length; i++) {
    const c = ersatz[i];
    const n = ersatz[i + 1];
    if (c === "#" && n === "#") {
      text += "#";
      i++;
    } else if (c === "#" && n !== undefined && /\d/.test(n)) {
      marken.push({ nr: Number(n), pos: text.length });
      i++;
    } else {
      text += c;
    }
  }
  if (!marken.some((m) => m.nr === 0)) marken.push({ nr: 0, pos: text.length });
  // Stable sort: two stops with one number keep their order in the text.
  const stopps = marken.sort((a, b) => (a.nr === 0 ? 10 : a.nr) - (b.nr === 0 ? 10 : b.nr));
  return { text, stopps };
}

/** A stop in the document. A `#0` is a point: it marks where Tab leaves its snippet. */
export interface Stopp {
  von: number;
  bis: number;
  punkt: boolean;
}

export interface Stopps {
  liste: Stopp[];
  jetzt: number;
}

export const setzeStopps = StateEffect.define<Stopps | null>({ map: (v, m) => v && verschiebe(v, m) });

function verschiebe(v: Stopps, m: ChangeDesc): Stopps {
  return { ...v, liste: v.liste.map((s) => verschiebeStopp(s, m)) };
}

/**
 * The stops after Ctrl+Z. The stops of a snippet that is taken back go with it, or Tab would stop
 * in what was typed before; `null` if there is none left to go to. Only for undo: Backspace in an
 * empty `{|}` also deletes the text around a stop, but the way to the next one stays.
 */
function nimmZurueck(v: Stopps, m: ChangeDesc): Stopps | null {
  const weg = (pos: number) => m.mapPos(pos, 1, MapMode.TrackDel) === null;
  const bleibt = v.liste.map((s) => !weg(s.von) && !weg(s.bis));
  const liste = v.liste.filter((_, i) => bleibt[i]).map((s) => verschiebeStopp(s, m));
  const jetzt = bleibt.slice(0, v.jetzt).filter(Boolean).length;
  return jetzt < liste.length - 1 ? { liste, jetzt } : null;
}

function verschiebeStopp(s: Stopp, m: ChangeDesc): Stopp {
  // Typing into an empty stop must widen it: the start stays, the end moves along. A point is
  // pushed ahead of whatever is typed right before it.
  return s.punkt
    ? { ...s, von: m.mapPos(s.von, 1), bis: m.mapPos(s.bis, 1) }
    : { ...s, von: m.mapPos(s.von, -1), bis: m.mapPos(s.bis, 1) };
}

const stoppMarke = Decoration.mark({ class: "cm-tabstopp" });

/** The open snippet's stops; it ends at the last stop, with Esc, a click, or when the cursor leaves it. */
export const stoppFeld = StateField.define<Stopps | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setzeStopps)) return e.value;
    if (!v) return v;
    if (tr.isUserEvent("select.pointer")) return null;
    if (tr.docChanged) v = tr.isUserEvent("undo") ? nimmZurueck(v, tr.changes) : verschiebe(v, tr.changes);
    if (!v) return v;
    const kopf = tr.state.selection.main.head;
    const von = Math.min(...v.liste.map((s) => s.von));
    const bis = Math.max(...v.liste.map((s) => s.bis));
    return kopf < von || kopf > bis ? null : v;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v) =>
      Decoration.set(
        (v?.liste ?? []).filter((s, i) => !s.punkt && i !== v?.jetzt && s.bis > s.von).map((s) => stoppMarke.range(s.von, s.bis)),
        true,
      ),
    ),
});

function imCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (CODE.has(n.name)) return true;
  }
  return false;
}

/** The single cursor, or `null` for a selection or several cursors: snippets leave those alone. */
function cursor(state: EditorState): number | null {
  const sel = state.selection;
  return sel.ranges.length === 1 && sel.main.empty ? sel.main.head : null;
}

/**
 * Replaces `von`–`bis` by a snippet; Ctrl+Z goes back to what was typed. A snippet inside a stop
 * of another one comes first, then Tab goes on with the outer one: a Greek letter in the
 * numerator keeps the way to the denominator.
 */
export function entfaltung(state: EditorState, von: number, bis: number, ersatz: string): TransactionSpec {
  const { text, stopps } = entfalte(ersatz);
  const aenderung = ChangeSet.of({ from: von, to: bis, insert: text }, state.doc.length);
  const aussen = state.field(stoppFeld, false);
  const rest = aussen ? aussen.liste.slice(aussen.jetzt + 1).map((s) => verschiebeStopp(s, aenderung)) : [];
  const liste = [...stopps.map((s) => ({ von: von + s.pos, bis: von + s.pos, punkt: s.nr === 0 })), ...rest];
  return {
    changes: { from: von, to: bis, insert: text },
    selection: EditorSelection.cursor(liste[0].von),
    effects: setzeStopps.of(liste.length > 1 ? { liste, jetzt: 0 } : null),
    annotations: isolateHistory.of("full"),
    userEvent: "input.snippet",
    scrollIntoView: true,
  };
}

/** The expansion of the trigger before the cursor, if there is one. */
export function snippetSpec(state: EditorState, auto: boolean, liste: readonly Snippet[] = SNIPPETS): TransactionSpec | null {
  const pos = cursor(state);
  if (pos === null || imCode(state, pos)) return null;
  const zeile = state.doc.lineAt(pos);
  const vor = state.sliceDoc(Math.max(zeile.from, pos - VOR_ZEICHEN), pos);
  const t = suche(liste, vor, formelAn(state, pos) ? "mathe" : "text", auto);
  return t ? entfaltung(state, pos - t.laenge, pos, t.ersatz) : null;
}

/** To the next (`schritt` 1) or previous (-1) stop. */
export function stoppSpec(state: EditorState, schritt: 1 | -1): TransactionSpec | null {
  const v = state.field(stoppFeld, false);
  if (!v) return null;
  const j = v.jetzt + schritt;
  const s = v.liste[j];
  if (!s) return null;
  return {
    selection: EditorSelection.range(s.von, s.bis),
    effects: setzeStopps.of(j === v.liste.length - 1 ? null : { ...v, jetzt: j }),
    scrollIntoView: true,
  };
}

/** `$|$` alone on a line, then Tab: a formula of its own lines. */
function blockAusLeererFormel(state: EditorState, pos: number): TransactionSpec | null {
  const zeile = state.doc.lineAt(pos);
  if (zeile.text !== "$$" || pos !== zeile.from + 1) return null;
  return entfaltung(state, zeile.from, zeile.to, "$$\n#1\n$$#0");
}

/** Out of the bracket the cursor is in (`\frac{a|}` → `\frac{a}|`), at last out of the formula. */
function ausKlammern(state: EditorState, pos: number): TransactionSpec | null {
  const ort = formelAn(state, pos);
  if (!ort) return null;
  let ziel = ort.bis;
  // Brackets that open after the cursor are not the one it is in: `\frac{a| + (b)}` leaves the `}`.
  // Braces count by themselves, they always come in pairs; `[0,1[` never closes its bracket.
  const tiefe = { geschweift: 0, andere: 0 };
  for (const m of state.sliceDoc(pos, ort.innenBis).matchAll(/[()[\]{}]/g)) {
    const art = "{}".includes(m[0]) ? "geschweift" : "andere";
    tiefe[art] += "([{".includes(m[0]) ? 1 : -1;
    if (tiefe[art] < 0) {
      ziel = pos + m.index + 1;
      break;
    }
  }
  return ziel === pos ? null : { selection: EditorSelection.cursor(ziel), scrollIntoView: true };
}

/**
 * What Tab does, in this order: expand the snippet before the cursor, go to the next stop, turn
 * an empty `$$` line into a block, leave the bracket or the formula. `null`: Tab indents as usual.
 */
export function tabSpec(state: EditorState): TransactionSpec | null {
  const pos = cursor(state);
  if (pos === null) return stoppSpec(state, 1);
  return (
    snippetSpec(state, false) ?? stoppSpec(state, 1) ?? blockAusLeererFormel(state, pos) ?? ausKlammern(state, pos)
  );
}

/** Enter at the end of a `$$` line that opens a formula: the closing `$$` comes along. */
export function enterSpec(state: EditorState): TransactionSpec | null {
  const pos = cursor(state);
  if (pos === null) return null;
  const zeile = state.doc.lineAt(pos);
  if (zeile.text.trim() !== "$$" || pos !== zeile.to) return null;
  const ort = formelAn(state, pos);
  const einzug = zeile.text.slice(0, zeile.text.indexOf("$$"));
  if (!ort || ort.art !== "block" || ort.geschlossen || ort.von !== zeile.from + einzug.length) return null;
  // Without the indent of the `$$` the lines would fall out of its list item.
  return entfaltung(state, pos, pos, `\n${einzug}#1\n${einzug}$$#0`);
}

function lauf(spec: (s: EditorState) => TransactionSpec | null) {
  return (view: EditorView) => {
    if (view.state.readOnly) return false;
    const s = spec(view.state);
    if (!s) return false;
    view.dispatch(s);
    return true;
  };
}

/** Typed characters: auto snippets fire right after the character that completes them. */
const beimTippen = EditorView.inputHandler.of((view, von, bis, text, einfuegen) => {
  if (view.state.readOnly || view.composing || von !== bis) return false;
  // Most keystrokes complete no trigger: find that out from the text alone, before any state is built.
  const vor = view.state.sliceDoc(Math.max(view.state.doc.lineAt(von).from, von - VOR_ZEICHEN), von) + text;
  if (!suche(SNIPPETS, vor, "mathe", true) && !suche(SNIPPETS, vor, "text", true)) return false;
  const getippt = einfuegen();
  const spec = snippetSpec(getippt.state, true);
  if (!spec) return false;
  // Two steps: the character is typed, then replaced; Ctrl+Z undoes only the replacement.
  view.dispatch(getippt);
  view.dispatch(spec);
  return true;
});

/** Snippets and tab stops for formulas. The list itself is data in `snippets.ts`. */
export function snippets(): Extension {
  return [
    stoppFeld,
    // Before auto-closing: `lr(` must reach the snippet, not become `lr()`.
    Prec.high(beimTippen),
    Prec.high(
      keymap.of([
        { key: "Tab", run: lauf(tabSpec), shift: lauf((s) => stoppSpec(s, -1)) },
        { key: "Enter", run: lauf(enterSpec) },
        {
          key: "Escape",
          run: (view) => {
            if (!view.state.field(stoppFeld, false)) return false;
            view.dispatch({ effects: setzeStopps.of(null) });
            return true;
          },
        },
      ]),
    ),
  ];
}
