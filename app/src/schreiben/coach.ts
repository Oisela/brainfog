// The coach in the editor (0.8.30, features 2 and 3): marks in the text, the jump key, writing
// the spot anew. It hangs on the editor through `erweiterungen` and never changes the text; it
// only moves the selection. Marks and the jump target come from the core (`schreiben_marken`,
// `schreiben_sprung`); this holds only the spot being repaired.
//
// Answers come back after more typing may have happened: every answer belongs to the text it was
// asked for and is dropped if the text has changed since (a new check is on its way then).

import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  showTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import {
  schreibenEigenesWort,
  schreibenKi,
  schreibenMarken,
  schreibenSprung,
  type KiStand,
  type SchreibMarke,
  type SchreibMarken,
} from "./api";
import {
  KLASSE,
  bestaetigtMit,
  bestaetigungOk,
  heimNach,
  hinweisFuer,
  hinweisStufe,
  inReparatur,
  istSprung,
  neueReparatur,
  reparaturErgebnis,
  reparaturText,
  schweizerSs,
  stelleEnde,
  sprungTaste,
  woerterKi,
  type Reparatur,
} from "./reparatur";
import type { Stufe } from "./stufe";

/** Pause after a keystroke before the marks are asked again; typing must never wait for them. */
export const MARKEN_MS = 150;
/** Without typing this long, the last sentence counts as done (the draft's `idle`). */
export const RUHE_MS = 2000;
/** How long a fixed spot stays green. */
export const GRUEN_MS = 600;

interface Tipp {
  pos: number;
  text: string;
  frage: boolean;
}

const setzeMarken = StateEffect.define<readonly SchreibMarke[]>();
const setzeTipp = StateEffect.define<Tipp | null>();
const setzeGruen = StateEffect.define<{ from: number; to: number } | null>();

const markenFeld = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let s = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setzeMarken)) {
        s = Decoration.set(
          e.value
            .filter((m) => m.end > m.start && m.end <= tr.state.doc.length)
            .map((m) => Decoration.mark({ class: `schreib-${KLASSE[m.art]}` }).range(m.start, m.end)),
          true,
        );
      }
    }
    return s;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const gruenFeld = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let s = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setzeGruen)) {
        const g = e.value;
        s = g && g.to > g.from ? Decoration.set([Decoration.mark({ class: "schreib-gut" }).range(g.from, g.to)]) : Decoration.none;
      }
    }
    return s;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** What stands above the spot: a plain note, not a button (feature 3: he types the solution himself). */
const tippFeld = StateField.define<Tooltip | null>({
  create: () => null,
  update(t, tr) {
    let neu = t && tr.docChanged ? { ...t, pos: tr.changes.mapPos(t.pos) } : t;
    for (const e of tr.effects) {
      if (e.is(setzeTipp)) {
        const v = e.value;
        neu = v && {
          pos: v.pos,
          above: true,
          create: () => {
            const dom = document.createElement("div");
            dom.className = v.frage ? "schreib-tipp frage" : "schreib-tipp";
            dom.textContent = v.text;
            dom.dataset.testid = "schreib-tipp";
            return { dom };
          },
        };
      }
    }
    return neu;
  },
  provide: (f) => showTooltip.from(f),
});

export interface CoachSteuerung {
  /** Goes into the editor's `erweiterungen`. */
  erweiterung: Extension;
  /** Another stage: "Aus" clears the marks; the others check again. */
  setzeStufe(s: Stufe): void;
}

/** Rounds of AI work in a row; the page asks a few sentences at a time and stops after this many. */
const KI_RUNDEN = 6;

/**
 * `melde`: the marks after every check (coach line), `null` when the coach is off.
 * `meldeKi`: what the last AI round did (line), `null` when nothing is asked.
 */
export function coach(
  start: Stufe,
  melde: (m: SchreibMarken | null) => void,
  meldeKi: (k: KiStand | null) => void = () => {},
  /** A spelling that was repaired (feeds „Üben“): wrong, right, tries, whether the solution was shown. */
  meldeFehler: (falsch: string, richtig: string, versuche: number, loesung: boolean) => void = () => {},
): CoachSteuerung {
  let stufe = start;
  let aktiv: Coach | null = null;
  // A function, not a narrowed variable: the stage may change while an answer is on its way.
  const aus = () => stufe === "aus";

  class Coach {
    rep: Reparatur | null = null;
    idle = false;
    beschaeftigt = false;
    nr = 0;
    uhr = 0;
    ruhe = 0;
    gruen = 0;
    kiLaeuft = false;
    /** The text an AI round failed for: not asked again until the text changes. */
    kiFehlerBei: string | null = null;

    constructor(readonly view: EditorView) {
      aktiv = this;
      this.plane();
      this.ruheStart();
    }

    /** Without typing the text counts as paused: an opened text is asked once, too. */
    ruheStart() {
      clearTimeout(this.ruhe);
      this.ruhe = window.setTimeout(() => {
        this.idle = true;
        void this.pruefe();
      }, RUHE_MS);
    }

    /** The spot being repaired, highlighted while it grows and shrinks with typing. */
    stelle(): DecorationSet {
      const r = this.rep;
      if (!r) return Decoration.none;
      const bis = stelleEnde(r, this.view.state.doc.length);
      return bis > r.start ? Decoration.set([Decoration.mark({ class: "schreib-dran" }).range(r.start, bis)]) : Decoration.none;
    }

    get text() {
      return this.view.state.doc.toString();
    }

    /** Dispatching from inside an update is not allowed; this runs right after it. */
    spaeter(f: () => void) {
      queueMicrotask(() => {
        if (aktiv === this) f();
      });
    }

    plane(sofort = false) {
      clearTimeout(this.uhr);
      this.uhr = window.setTimeout(() => void this.pruefe(), sofort ? 0 : MARKEN_MS);
    }

    async pruefe() {
      const nr = ++this.nr;
      if (aus()) {
        this.view.dispatch({ effects: setzeMarken.of([]) });
        melde(null);
        meldeKi(null);
        return;
      }
      // A repair in progress: the marks stay as they are until it ends (the draft pauses too).
      if (this.rep) return;
      const text = this.text;
      const sel = this.view.state.selection.main;
      try {
        const m = await schreibenMarken(text, sel.empty ? sel.head : null, this.idle, schweizerSs(), stufe === "saetze");
        if (nr !== this.nr || aktiv !== this || this.text !== text || aus()) return;
        this.view.dispatch({ effects: setzeMarken.of(m.marken) });
        melde(m);
        if (this.idle) void this.kiRunden(text);
      } catch {
        // Without an answer the marks stay as they were; writing goes on.
      }
    }

    /**
     * The AI work, only when he has paused (a word or sentence is done then). The answers stay in
     * the app; every round that brought something asks for the marks again. Typing ends it: the
     * answers belong to a text that is gone.
     */
    async kiRunden(text: string) {
      const woerter = woerterKi();
      const saetze = stufe === "saetze";
      if (this.kiLaeuft || this.rep || aus() || (!woerter && !saetze) || this.kiFehlerBei === text) return;
      this.kiLaeuft = true;
      try {
        for (let i = 0; i < KI_RUNDEN; i++) {
          const sel = this.view.state.selection.main;
          const k = await schreibenKi(text, sel.empty ? sel.head : null, true, saetze, woerter);
          if (aktiv !== this || this.text !== text || aus()) return;
          if (k.fehler) this.kiFehlerBei = text;
          meldeKi(k);
          if (k.fehler || k.gefragt === 0) return;
          const m = await schreibenMarken(text, sel.empty ? sel.head : null, true, schweizerSs(), saetze);
          if (aktiv !== this || this.text !== text || aus() || this.rep) return;
          this.view.dispatch({ effects: setzeMarken.of(m.marken) });
          melde(m);
        }
      } catch {
        this.kiFehlerBei = text;
      } finally {
        this.kiLaeuft = false;
      }
    }

    update(u: ViewUpdate) {
      const sel = u.state.selection.main;
      if (this.rep) {
        const text = u.state.doc.toString();
        // Only his own typing repairs; a text loaded anew from the file ends the repair.
        const getippt = !u.docChanged || u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete"));
        if (getippt && inReparatur(this.rep, text, sel.from, sel.to)) {
          if (u.docChanged) {
            this.rep.typed = true;
            const typed = reparaturText(this.rep, text);
            const r = reparaturErgebnis(this.rep, typed);
            if (r?.done) {
              const start = this.rep.start;
              this.spaeter(() => this.fertig(r.home, start, typed.length));
            }
          }
          return;
        }
        // Typed or clicked somewhere else: the repair ends, the normal check runs.
        this.rep = null;
        this.spaeter(() => this.view.dispatch({ effects: setzeTipp.of(null) }));
      }
      if (u.docChanged) {
        this.idle = false;
        this.ruheStart();
      }
      if (u.docChanged || u.selectionSet) this.plane();
    }

    zeigeTipp(r: Reparatur) {
      const h = hinweisFuer(r, hinweisStufe());
      return setzeTipp.of(h && { pos: r.start, ...h });
    }

    async springe(nochmal: boolean) {
      if (this.beschaeftigt) return;
      this.beschaeftigt = true;
      try {
        const text = this.text;
        const sel = this.view.state.selection.main;
        const rep = this.rep;
        const cursor = nochmal || !sel.empty ? null : sel.head;
        const antwort = await schreibenMarken(text, cursor, this.idle, schweizerSs(), stufe === "saetze");
        const { marken } = antwort;
        const m = await schreibenSprung(marken, nochmal && rep ? rep.start : sel.from, nochmal);
        if (!m || this.text !== text || aktiv !== this) return;
        const home = nochmal && rep ? heimNach(rep, reparaturText(rep, text).length) : sel.to;
        this.rep = neueReparatur(m, home, text.length);
        this.view.dispatch({
          selection: { anchor: m.start, head: m.end },
          effects: [setzeMarken.of(marken), this.zeigeTipp(this.rep), EditorView.scrollIntoView(m.start, { y: "center" })],
        });
        melde(antwort);
      } catch {
        // No jump without an answer.
      } finally {
        this.beschaeftigt = false;
      }
    }

    async bestaetige() {
      const r = this.rep;
      if (!r || this.beschaeftigt) return;
      const text = this.text;
      const typed = reparaturText(r, text);
      if (!typed.trim()) return;
      this.beschaeftigt = true;
      try {
        const antwort = await schreibenMarken(text, null, true, schweizerSs(), stufe === "saetze");
        const { marken } = antwort;
        // Typing meanwhile wins: this result is about a text that is gone.
        if (this.rep !== r || this.text !== text) return;
        const e = reparaturErgebnis(r, typed, bestaetigungOk(r, marken, text));
        if (!e) return;
        if (e.done) return this.fertig(e.home, r.start, typed.length);
        this.rep = e.rep;
        this.view.dispatch({
          selection: { anchor: r.start, head: r.start + typed.length },
          effects: [setzeMarken.of(marken), this.zeigeTipp(e.rep)],
        });
        melde(antwort);
      } catch {
        // Nothing decided; he confirms again.
      } finally {
        this.beschaeftigt = false;
      }
    }

    /** The spot is right: green for a moment, the cursor back where he was writing. */
    fertig(home: number, start: number, len: number) {
      const r = this.rep;
      this.rep = null;
      if (r && KLASSE[r.art] === "falsch") {
        const richtig = this.view.state.doc.sliceString(start, start + len);
        // Only a changed word is a mistake; the solution counts as shown once a try missed.
        if (richtig.trim() && richtig !== r.wrong) meldeFehler(r.wrong, richtig, r.misses + 1, r.misses > 0);
      }
      const pos = Math.min(home, this.view.state.doc.length);
      this.view.dispatch({
        selection: { anchor: pos },
        effects: [setzeTipp.of(null), setzeGruen.of({ from: start, to: start + len })],
      });
      clearTimeout(this.gruen);
      this.gruen = window.setTimeout(() => aktiv === this && this.view.dispatch({ effects: setzeGruen.of(null) }), GRUEN_MS);
      this.plane(true);
    }

    /** Esc: back where he was writing, the mark stays. */
    abbrechen() {
      const r = this.rep;
      if (!r) return;
      this.rep = null;
      const home = heimNach(r, reparaturText(r, this.text).length);
      this.view.dispatch({ selection: { anchor: Math.min(home, this.view.state.doc.length) }, effects: setzeTipp.of(null) });
      this.plane(true);
    }

    /** „Ja“ at a misspelled word: it is right; it joins the own words and the mark is gone. */
    async wortStimmt() {
      const r = this.rep;
      if (!r || r.art !== "wort" || this.beschaeftigt) return;
      this.beschaeftigt = true;
      try {
        await schreibenEigenesWort(reparaturText(r, this.text), true);
        if (this.rep !== r) return;
        this.rep = null;
        this.view.dispatch({
          selection: { anchor: Math.min(heimNach(r, reparaturText(r, this.text).length), this.view.state.doc.length) },
          effects: setzeTipp.of(null),
        });
        this.plane(true);
      } catch {
        // Not saved: the mark stays, he can press again.
      } finally {
        this.beschaeftigt = false;
      }
    }

    taste(e: KeyboardEvent): boolean {
      if (e.isComposing || aus()) return false;
      const sprung = istSprung(e, sprungTaste());
      const r = this.rep;
      // „Das Wort stimmt“ is its own action at the red mark, not the Ja key (that one is for moving).
      if (r && !r.typed && e.key === "Enter" && e.ctrlKey) void this.wortStimmt();
      else if (r) {
        if (e.key === "Escape") this.abbrechen();
        else if (sprung && !r.typed) void this.springe(true);
        else if (sprung || bestaetigtMit(r, e.key)) void this.bestaetige();
        else return false;
      } else if (sprung) {
        void this.springe(false);
      } else {
        return false;
      }
      e.preventDefault();
      return true;
    }

    destroy() {
      clearTimeout(this.uhr);
      clearTimeout(this.ruhe);
      clearTimeout(this.gruen);
      if (aktiv === this) aktiv = null;
    }
  }

  const plugin = ViewPlugin.fromClass(Coach, {
    decorations: (c) => c.stelle(),
    eventHandlers: {
      keydown(e) {
        return this.taste(e);
      },
    },
  });

  return {
    erweiterung: [
      markenFeld,
      gruenFeld,
      tippFeld,
      // The key handler runs before every other keymap (Enter, Esc of the note page).
      Prec.highest(plugin),
      // With the coach on, the browser's spelling would draw a second underline (feature 2).
      Prec.highest(EditorView.contentAttributes.of(() => (aus() ? null : { spellcheck: "false" }))),
    ],
    setzeStufe(s) {
      stufe = s;
      const c = aktiv;
      if (!c) return;
      c.rep = null;
      c.kiFehlerBei = null;
      c.view.dispatch({ effects: setzeTipp.of(null) });
      c.plane(true);
      c.ruheStart();
    },
  };
}
