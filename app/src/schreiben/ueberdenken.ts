// „Überdenken“ in the editor (0.8.30, feature 5): remarks as a kind of mark of their own, and
// the sentences the coach would move, shown as two dots and a line. Nothing here changes the text
// except `verschiebung`, which the coach's owner applies on his yes, in one transaction.
//
// What belongs where is decided in the core: which spot is a remark, which move is real (two
// different whole sentences, a real change of order). This only keeps them while he types
// (positions move with the text) and draws them.

import { StateEffect, StateField, type ChangeSpec } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";
import type { SchreibMarke } from "./api";

/** A remark on a spot: what does not fit, why, and what the coach would do. */
export interface Anm {
  from: number;
  to: number;
  was: string;
  warum: string;
  tun: string;
  /** The coach's own wording of the spot, to type off after a miss; empty if there is none. */
  fassung: string;
}

/** A sentence (or, with `wort`, one word) that should move from `von`–`bis` to behind `nach`, with the reason. */
export interface Vor {
  von: number;
  bis: number;
  nach: number;
  satz: string;
  grund: string;
  /** A word of the stage „Sätze“ (SW1): it comes and goes with the marks, not with „Überdenken“. */
  wort?: boolean;
}

export const setzeAnmerkungen = StateEffect.define<readonly Anm[]>();
export const entferneAnmerkung = StateEffect.define<number>();
export const setzeVorschlaege = StateEffect.define<readonly Vor[]>();
export const entferneVorschlag = StateEffect.define<number>();
/** Replaces the word moves only; the sentence moves of „Überdenken“ stay. */
export const setzeWortVorschlaege = StateEffect.define<readonly Vor[]>();
export const setzeGrund = StateEffect.define<{ pos: number; text: string } | null>();

/** The remarks, moving with the text; one whose spot is gone is dropped. */
export const anmerkungFeld = StateField.define<readonly Anm[]>({
  create: () => [],
  update(liste, tr) {
    let l = liste;
    if (tr.docChanged) {
      l = l
        .map((a) => ({ ...a, from: tr.changes.mapPos(a.from, -1), to: tr.changes.mapPos(a.to, 1) }))
        .filter((a) => a.to > a.from);
    }
    for (const e of tr.effects) {
      if (e.is(setzeAnmerkungen)) l = e.value.filter((a) => a.to <= tr.state.doc.length);
      if (e.is(entferneAnmerkung)) l = l.filter((a) => a.from !== e.value);
    }
    return l;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (l) =>
      Decoration.set(
        l.map((a) => Decoration.mark({ class: "schreib-anmerkung" }).range(a.from, a.to)),
        true,
      ),
    ),
});

class Punkt extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "schreib-punkt";
    s.setAttribute("aria-hidden", "true");
    return s;
  }
  eq() {
    return true;
  }
}

/** The proposed moves, moving with the text; one whose sentence was touched is dropped. */
export const vorschlagFeld = StateField.define<readonly Vor[]>({
  create: () => [],
  update(liste, tr) {
    let l = liste;
    if (tr.docChanged) {
      l = l
        .map((v) => ({
          ...v,
          von: tr.changes.mapPos(v.von, 1),
          bis: tr.changes.mapPos(v.bis, -1),
          nach: tr.changes.mapPos(v.nach, -1),
        }))
        .filter((v) => v.bis > v.von);
    }
    for (const e of tr.effects) {
      if (e.is(setzeVorschlaege)) l = e.value.filter((v) => v.bis <= tr.state.doc.length && v.nach <= tr.state.doc.length);
      if (e.is(entferneVorschlag)) l = l.filter((v) => v.von !== e.value);
      if (e.is(setzeWortVorschlaege)) {
        const satz = l.filter((v) => !v.wort);
        const neu = e.value.filter((w) => w.bis <= tr.state.doc.length && w.nach <= tr.state.doc.length && !satz.some((v) => v.von === w.von));
        l = [...satz, ...neu];
      }
    }
    return l;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (l) =>
      Decoration.set(
        l.flatMap((v) => [
          Decoration.widget({ widget: new Punkt(), side: -1 }).range(v.von),
          Decoration.widget({ widget: new Punkt(), side: 1 }).range(v.nach),
        ]),
        true,
      ),
    ),
});

/** The reason under the place the sentence would go. */
export const grundFeld = StateField.define<Tooltip | null>({
  create: () => null,
  update(t, tr) {
    let neu = t && tr.docChanged ? { ...t, pos: tr.changes.mapPos(t.pos) } : t;
    for (const e of tr.effects) {
      if (e.is(setzeGrund)) {
        const v = e.value;
        neu = v && {
          pos: v.pos,
          above: false,
          create: () => {
            const dom = document.createElement("div");
            dom.className = "schreib-tipp";
            dom.textContent = v.text;
            dom.dataset.testid = "schreib-grund";
            return { dom };
          },
        };
      }
    }
    return neu;
  },
  provide: (f) => showTooltip.from(f),
});

/**
 * The line between the two dots, in the margin left of the text so it never runs through it.
 * It is drawn from the places of the two ends and drawn anew when the text or the page moves.
 */
export const linie = ViewPlugin.fromClass(
  class {
    dom: HTMLElement;
    constructor(readonly view: EditorView) {
      this.dom = document.createElement("div");
      this.dom.className = "schreib-linien";
      this.dom.setAttribute("aria-hidden", "true");
      view.dom.appendChild(this.dom);
      this.messen();
    }
    update(u: { docChanged: boolean; viewportChanged: boolean; geometryChanged: boolean; transactions: readonly { effects: readonly StateEffect<unknown>[] }[] }) {
      const neu = u.transactions.some((t) => t.effects.some((e) => e.is(setzeVorschlaege) || e.is(entferneVorschlag) || e.is(setzeWortVorschlaege)));
      if (u.docChanged || u.viewportChanged || u.geometryChanged || neu) this.messen();
    }
    messen() {
      this.view.requestMeasure({
        read: (view) => {
          try {
            const b = view.dom.getBoundingClientRect();
            const c = view.contentDOM.getBoundingClientRect();
            return view.state.field(vorschlagFeld).flatMap((v, i) => {
              const a = view.coordsAtPos(v.von);
              const z = view.coordsAtPos(v.nach);
              if (!a || !z) return [];
              return [{ y1: (a.top + a.bottom) / 2 - b.top, y2: (z.top + z.bottom) / 2 - b.top, x: Math.max(2, c.left - b.left - 12 - i * 8) }];
            });
          } catch {
            // No layout (no measuring): no line.
            return [];
          }
        },
        write: (linien) => {
          this.dom.replaceChildren(
            ...linien.map((l) => {
              const e = document.createElement("span");
              e.className = "schreib-linie";
              e.style.cssText = `left:${l.x}px;top:${Math.min(l.y1, l.y2)}px;height:${Math.abs(l.y2 - l.y1)}px`;
              return e;
            }),
          );
        },
      });
    }
    destroy() {
      this.dom.remove();
    }
  },
);

/**
 * The marks the core gave a new place (a word in the wrong place, SW1) become moves: dots, line,
 * Ja and Nein like a sentence. `nein`: the ones he already said no to (word and reason).
 */
export function wortVorschlaege(marken: readonly SchreibMarke[], text: string, nein: ReadonlySet<string>): Vor[] {
  return marken
    .filter((m) => m.nach != null)
    .map((m) => ({ von: m.start, bis: m.end, nach: m.nach!, satz: text.slice(m.start, m.end), grund: m.frage, wort: true }))
    .filter((v) => !nein.has(wortSchluessel(v)));
}

export const wortSchluessel = (v: Vor) => `${v.satz}|${v.grund}`;

/** The remark a moved sentence gets when its first word leaned on the sentence that stood before it. */
export function anschlussAnmerkung(a: { at: number; len: number; wort: string }): Anm {
  return {
    from: a.at,
    to: a.at + a.len,
    was: `Der Anschluss „${a.wort}“ passt vielleicht nicht mehr.`,
    warum: "Der Satz hat seinen Platz gewechselt und beginnt mit einem Wort, das sich auf den Satz davor stützt.",
    tun: `Prüfe, ob sich „${a.wort}“ noch auf den Satz davor bezieht, und ändere es sonst.`,
    fassung: "",
  };
}

/** The remark as a mark for the jump: the whole remark stands above it, as set by nothing else. */
export function anmerkungMarke(a: Anm, text: string): SchreibMarke {
  return {
    start: a.from,
    end: a.to,
    word: text.slice(a.from, a.to),
    art: "anmerkung",
    frage: `${a.was} ${a.warum} Ich würde: ${a.tun}`,
    // After a miss: the coach's wording, to type off. Without one the advice stands in `frage` only.
    right: a.fassung,
  };
}

/** The proposed move as a mark for the jump: the sentence, with the reason and the keys. */
export function vorschlagMarke(v: Vor, text: string, ja: string, nein: string): SchreibMarke {
  return {
    start: v.von,
    end: v.bis,
    word: text.slice(v.von, v.bis),
    art: "anmerkung",
    frage: vorschlagText(v, ja, nein),
    right: "",
  };
}

export function vorschlagText(v: Vor, ja: string, nein: string): string {
  return `${v.grund} Verschieben: ${ja}. Lassen: ${nein}.`;
}

/**
 * The changes that move the sentence in one transaction: out with it and the blank after it (or
 * before it at the end), in behind `nach` with a blank. `null` if the text is no longer what the
 * AI read there, or the place is in the sentence itself.
 */
export function verschiebung(text: string, v: Vor): ChangeSpec[] | null {
  if (text.slice(v.von, v.bis) !== v.satz) return null;
  if (v.nach > text.length) return null;
  let von = v.von;
  let bis = v.bis;
  const hinten = /^[ \t]*/.exec(text.slice(bis))![0].length;
  if (hinten > 0) bis += hinten;
  else von -= /[ \t]*$/.exec(text.slice(0, von))![0].length;
  if (v.nach >= von && v.nach <= bis) return null;
  // Already stands right behind that place: nothing to move.
  if (text.slice(v.nach).trimStart().startsWith(v.satz) && /^\s*$/.test(text.slice(v.nach, v.von))) return null;
  return [
    { from: von, to: bis },
    { from: v.nach, insert: ` ${v.satz}` },
  ];
}
