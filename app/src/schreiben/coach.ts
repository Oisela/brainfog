// The coach in the editor (0.8.30, features 2 and 3): marks in the text, the jump key, writing
// the spot anew. It hangs on the editor through `erweiterungen` and never changes the text; it
// only moves the selection. Marks and the jump target come from the core (`schreiben_marken`,
// `schreiben_sprung`); this holds only the spot being repaired.
//
// Answers come back after more typing may have happened: every answer belongs to the text it was
// asked for and is dropped if the text has changed since (a new check is on its way then).

import { isolateHistory } from "@codemirror/commands";
import { istAltGr } from "../layout/tastatur";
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
  schreibenAnschluss,
  schreibenEigenesWort,
  schreibenKi,
  schreibenMarken,
  schreibenSprung,
  schreibenUeberdachtLogge,
  schreibenUeberdenken,
  type KiStand,
  type SchreibMarke,
  type SchreibMarken,
  type UeberdachtZahlen,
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
  jaTaste,
  neinTaste,
  neueReparatur,
  reparaturErgebnis,
  reparaturText,
  schweizerSs,
  stelleEnde,
  sprungTaste,
  woerterKi,
  type Reparatur,
} from "./reparatur";
import { abonniereCoachEinstellung, gesetzteCoachQualitaet, mitSaetzen, type Stufe } from "./stufe";
import { OHNE_AUSWAHL_LEISTE } from "../feedback/markierung";
import {
  anmerkungFeld,
  anmerkungMarke,
  anschlussAnmerkung,
  entferneAnmerkung,
  entferneVorschlag,
  grundFeld,
  linie,
  setzeAnmerkungen,
  setzeGrund,
  setzeVorschlaege,
  setzeWortVorschlaege,
  verschiebung,
  wortSchluessel,
  wortVorschlaege,
  vorschlagFeld,
  vorschlagMarke,
  vorschlagText,
  type Vor,
} from "./ueberdenken";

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
const merkeSchnell = StateEffect.define<{ from: number; to: number }>();
const leereSchnell = StateEffect.define<null>();

/**
 * What the coach put in itself in the stage „Schnell“ (SW2): faintly marked, and never changed a
 * second time. The ranges follow the text as it changes.
 */
const schnellFeld = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let s = set;
    if (tr.docChanged && tr.isUserEvent("undo")) {
      const rueck: { from: number; to: number }[] = [];
      tr.changes.iterChangedRanges((fromA, toA) => void rueck.push({ from: fromA, to: toA }));
      if (rueck.length > 0) {
        s = s.update({
          filter: (from, to) => !rueck.some((r) => (r.from < r.to ? from < r.to && r.from < to : from <= r.from && r.from <= to)),
        });
      }
    }
    s = s.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(merkeSchnell) && e.value.to > e.value.from) {
        s = s.update({ add: [Decoration.mark({ class: "schreib-schnell" }).range(e.value.from, e.value.to)] });
      }
      if (e.is(leereSchnell)) s = Decoration.none;
    }
    return s;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * The marks the coach puts in itself in the stage „Schnell“, last first so the earlier places stay
 * where they are: a solution that differs from the spot, no word move (that stays a proposal), not
 * at the cursor, not where the coach changed something already, and not a change it made once
 * (Strg+Z brings it back as a plain mark).
 */
export function einzusetzen(
  marken: readonly SchreibMarke[],
  text: string,
  cursor: number | null,
  geaendert: readonly { from: number; to: number }[],
  gemacht: ReadonlySet<string>,
): SchreibMarke[] {
  return marken
    .filter(
      (m) =>
        m.nach == null &&
        m.right.trim() !== "" &&
        m.end > m.start &&
        text.slice(m.start, m.end) !== m.right &&
        !(cursor != null && m.start <= cursor && cursor <= m.end) &&
        !geaendert.some((g) => m.start < g.to && g.from < m.end) &&
        !gemacht.has(schnellSchluessel(m)),
    )
    .sort((a, b) => b.start - a.start)
    .filter((m, i, l) => i === 0 || m.end <= l[i - 1].start);
}

export const schnellSchluessel = (m: SchreibMarke) => `${m.word}\u0000${m.right}`;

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

/** „Überdenken“ for the coach line: running, what is left to answer, why it failed. */
export interface UeberStand {
  laeuft: boolean;
  anmerkungen: number;
  vorschlaege: number;
  fehler: string | null;
}

export interface CoachSteuerung {
  /** Goes into the editor's `erweiterungen`. */
  erweiterung: Extension;
  /** Jumps to the next (or previous) mark in the editor, just like the jump key. True if a mark was selected. */
  springe(): Promise<boolean>;
  /** „Überdenken“ of the open text `id`: the whole text goes to the AI, only on this call. */
  ueberdenke(id: string): Promise<void>;
  /** „Das Wort stimmt“ for the misspelling that is selected: it joins the own words. */
  wortStimmt(): Promise<void>;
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
  meldeUeber: (u: UeberStand) => void = () => {},
  /** A spelling that was repaired (feeds „Üben“): wrong, right, tries, whether the solution was shown. */
  meldeFehler: (falsch: string, richtig: string, versuche: number, loesung: boolean, schnell?: boolean) => void = () => {},
  /** The misspelling selected for repair, or `null`: the line offers „Das Wort stimmt“ then. */
  meldeWort: (wort: string | null) => void = () => {},
  /** His Ja or Nein to a word move (SW1), for the log, in every stage. */
  meldeWortVorschlag: (wort: string, angenommen: boolean) => void = () => {},
  /** Why saving „Das Wort stimmt“ failed, or `null` when clear. */
  meldeWortFehler: (fehler: string | null) => void = () => {},
  /** A `.tex` source: the core checks only its prose (L3). */
  latex = false,
): CoachSteuerung {
  let stufe = start;
  let aktiv: Coach | null = null;
  // A function, not a narrowed variable: the stage may change while an answer is on its way.
  const aus = () => stufe === "aus";

  class Coach {
    rep: Reparatur | null = null;
    idle = false;
    beschaeftigt = false;
    wortLauf: Promise<void> | null = null;
    nr = 0;
    uhr = 0;
    ruhe = 0;
    gruen = 0;
    kiLauf: Promise<void> | null = null;
    kiNachholen = false;
    letztesWort: string | null = null;
    ueberLaeuft = false;
    /** The round of „Überdenken“ whose answers are counted for the log. */
    lauf: { id: string; zahlen: UeberdachtZahlen } | null = null;
    /** A proposed move waits for Ja or Nein; any typing or click elsewhere ends the wait. */
    vorschlagAktiv = false;
    /** Our own dispatch: not typing, so it does not end the wait. */
    eigen = false;
    /** The text an AI round failed for: not asked again until the text changes. */
    kiFehlerBei: string | null = null;
    /** Word moves he said no to: not offered again while this text is open (word and reason). */
    wortNein = new Set<string>();
    /** What the stage „Schnell“ put in once (word and solution): never put in again (SW2). */
    schnellGemacht = new Set<string>();
    /** Last seen explicit coach thoroughness; changes re-check the open text (#3020). */
    letzteQualitaet = gesetzteCoachQualitaet();
    stopEinstellung: () => void;

    constructor(readonly view: EditorView) {
      aktiv = this;
      this.stopEinstellung = abonniereCoachEinstellung(() => this.beiEinstellung());
      this.plane();
      this.ruheStart();
    }

    beiEinstellung() {
      const neu = gesetzteCoachQualitaet();
      if (neu === this.letzteQualitaet) return;
      this.letzteQualitaet = neu;
      this.kiFehlerBei = null;
      if (aus() || this.rep) return;
      if (this.kiLauf) {
        this.kiNachholen = true;
        return;
      }
      if (this.idle) this.kiRunden(this.text);
    }

    /** Without typing the text counts as paused: an opened text is asked once, too. */
    ruheStart() {
      clearTimeout(this.ruhe);
      this.ruhe = window.setTimeout(() => {
        this.ruhe = 0;
        this.idle = true;
        void this.pruefe();
      }, RUHE_MS);
    }

    ruheStopp(): boolean {
      if (!this.ruhe) return false;
      clearTimeout(this.ruhe);
      this.ruhe = 0;
      return true;
    }

    /** The spot being repaired, highlighted while it grows and shrinks with typing. */
    stelle(): DecorationSet {
      const r = this.rep;
      if (!r) return Decoration.none;
      const bis = stelleEnde(r, this.view.state.doc.length);
      return bis > r.start ? Decoration.set([Decoration.mark({ class: "schreib-dran", attributes: { [OHNE_AUSWAHL_LEISTE]: "" } }).range(r.start, bis)]) : Decoration.none;
    }

    get text() {
      return this.view.state.doc.toString();
    }

    /** The marks of the core: a word with a new place becomes a move, the rest stays a mark. */
    marken(marken: readonly SchreibMarke[], text: string) {
      return [
        setzeMarken.of(marken.filter((m) => m.nach == null)),
        setzeWortVorschlaege.of(wortVorschlaege(marken, text, this.wortNein)),
      ];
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
      if (this.wortLauf) await this.wortLauf;
      if (nr !== this.nr || aktiv !== this) return;
      if (aus()) {
        this.view.dispatch({ effects: this.marken([], "") });
        melde(null);
        meldeKi(null);
        return;
      }
      // A repair in progress: the marks stay as they are until it ends (the draft pauses too).
      if (this.rep) return;
      const text = this.text;
      const sel = this.view.state.selection.main;
      try {
        const m = await schreibenMarken(text, sel.empty ? sel.head : null, this.idle, schweizerSs(), mitSaetzen(stufe), latex);
        if (nr !== this.nr || aktiv !== this || this.text !== text || aus()) return;
        this.view.dispatch({ effects: this.marken(m.marken, text) });
        melde(m);
        if (this.idle && this.setzeEin(m.marken, text)) return;
        if (this.idle) this.kiRunden(text);
      } catch {
        // Without an answer the marks stay as they were; writing goes on.
      }
    }

    /**
     * The AI work, only when he has paused (a word or sentence is done then). The answers stay in
     * the app; every round that brought something asks for the marks again. Typing ends it: the
     * answers belong to a text that is gone.
     */
    kiRunden(text: string) {
      const woerter = woerterKi();
      const saetze = mitSaetzen(stufe);
      if (this.kiLauf || this.rep || aus() || (!woerter && !saetze) || this.kiFehlerBei === text) return;
      if (this.ueberLaeuft) {
        this.kiNachholen = true;
        return;
      }
      this.kiLauf = this.kiRundenLauf(text, woerter, saetze).finally(() => {
        this.kiLauf = null;
        if (this.kiNachholen && aktiv === this && this.idle && !this.ueberLaeuft && !this.rep && !aus()) {
          this.kiNachholen = false;
          this.kiRunden(this.text);
        }
      });
    }

    async kiRundenLauf(text: string, woerter: boolean, saetze: boolean) {
      try {
        for (let i = 0; i < KI_RUNDEN; i++) {
          if (this.ueberLaeuft) {
            this.kiNachholen = true;
            return;
          }
          const sel = this.view.state.selection.main;
          const k = await schreibenKi(
            text,
            sel.empty ? sel.head : null,
            true,
            saetze,
            woerter,
            stufe === "schnell",
            latex,
            gesetzteCoachQualitaet(),
          );
          if (aktiv !== this || this.text !== text || aus()) return;
          if (k.fehler) this.kiFehlerBei = text;
          meldeKi(k);
          if (k.fehler || k.gefragt === 0) return;
          const m = await schreibenMarken(text, sel.empty ? sel.head : null, true, schweizerSs(), saetze, latex);
          if (aktiv !== this || this.text !== text || aus() || this.rep) return;
          this.view.dispatch({ effects: this.marken(m.marken, text) });
          melde(m);
          if (this.setzeEin(m.marken, text)) return;
        }
      } catch {
        this.kiFehlerBei = text;
      }
    }

    /**
     * The stage „Schnell“ (SW2): the coach puts its solutions in itself, each as its own step for
     * Strg+Z. Whether it changed anything; the changed text is checked anew after the next pause.
     */
    setzeEin(marken: readonly SchreibMarke[], text: string): boolean {
      if (stufe !== "schnell" || this.view.state.readOnly || this.rep || this.wortLauf || this.ueberLaeuft || this.text !== text) return false;
      const sel = this.view.state.selection.main;
      const geaendert: { from: number; to: number }[] = [];
      this.view.state.field(schnellFeld).between(0, text.length, (from, to) => void geaendert.push({ from, to }));
      const liste = einzusetzen(marken, text, sel.empty ? sel.head : null, geaendert, this.schnellGemacht);
      for (const m of liste) {
        this.schnellGemacht.add(schnellSchluessel(m));
        this.eigenDispatch({
          changes: { from: m.start, to: m.end, insert: m.right },
          effects: merkeSchnell.of({ from: m.start, to: m.start + m.right.length }),
          annotations: isolateHistory.of("full"),
          userEvent: "input.schnell",
        });
        if (m.art === "wort") meldeFehler(m.word, m.right, 1, true, true);
      }
      return liste.length > 0;
    }

    /** Tells the line which word may be declared right: only a selected misspelling not yet typed over. */
    zeigeWort() {
      const r = this.rep;
      const w = r && r.art === "wort" && !r.typed ? r.wrong : null;
      if (w === this.letztesWort) return;
      this.letztesWort = w;
      meldeWort(w);
    }

    update(u: ViewUpdate) {
      // After the update: the repair state is settled then, and the line must not be set from inside it.
      this.spaeter(() => this.zeigeWort());
      const sel = u.state.selection.main;
      if (this.vorschlagAktiv && !this.eigen && (u.docChanged || u.selectionSet)) {
        this.vorschlagAktiv = false;
        this.spaeter(() => this.view.dispatch({ effects: setzeGrund.of(null) }));
      }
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

    async springe(nochmal: boolean): Promise<boolean> {
      if (this.beschaeftigt) return false;
      this.beschaeftigt = true;
      meldeWortFehler(null);
      try {
        const text = this.text;
        const sel = this.view.state.selection.main;
        const rep = this.rep;
        const cursor = nochmal || !sel.empty ? null : sel.head;
        const antwort = await schreibenMarken(text, cursor, this.idle, schweizerSs(), mitSaetzen(stufe), latex);
        if (this.text !== text || aktiv !== this || aus()) return false;
        const marken = antwort.marken.filter((m) => m.nach == null);
        // The word moves join the proposals first, so the key can go to them.
        this.eigenDispatch({ effects: this.marken(antwort.marken, text) });
        // The remarks and proposed moves are marks of their own kind: the core decides where the key goes.
        const st = this.view.state;
        const ja = jaTaste().label;
        const nein = neinTaste().label;
        const alle = [
          ...marken,
          ...st.field(anmerkungFeld).map((a) => anmerkungMarke(a, text)),
          ...st.field(vorschlagFeld).map((v) => vorschlagMarke(v, text, ja, nein)),
        ].sort((a, b) => a.start - b.start);
        const m = await schreibenSprung(alle, nochmal && rep ? rep.start : sel.from, nochmal);
        if (!m || this.text !== text || aktiv !== this || aus()) return false;
        const home = nochmal && rep ? heimNach(rep, reparaturText(rep, text).length) : sel.to;
        this.rep = neueReparatur(m, home, text.length);
        // A move of a sentence answers to Ja and Nein, a remark to his own writing.
        this.rep.vorschlag =
          m.art === "anmerkung" &&
          st.field(vorschlagFeld).some((v) => v.von === m.start) &&
          !st.field(anmerkungFeld).some((a) => a.from === m.start);
        this.view.dispatch({
          selection: { anchor: m.start, head: m.end },
          effects: [setzeMarken.of(marken), this.zeigeTipp(this.rep), EditorView.scrollIntoView(m.start, { y: "center" })],
        });
        melde(antwort);
        return true;
      } catch {
        // No jump without an answer.
        return false;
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
        const antwort = await schreibenMarken(text, null, true, schweizerSs(), mitSaetzen(stufe), latex);
        const marken = antwort.marken.filter((m) => m.nach == null);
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
      if (r?.art === "anmerkung" && !r.vorschlag) {
        this.view.dispatch({ effects: entferneAnmerkung.of(start) });
        if (this.lauf) this.lauf.zahlen.selbstGeloest++;
        this.meldeStand();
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

    meldeStand(laeuft = false, fehler: string | null = null) {
      const st = this.view.state;
      meldeUeber({ laeuft, anmerkungen: st.field(anmerkungFeld).length, vorschlaege: st.field(vorschlagFeld).length, fehler });
    }

    /** The end of a round goes to the log once: when the text is closed or thought over again. */
    logge() {
      const l = this.lauf;
      this.lauf = null;
      if (l) void schreibenUeberdachtLogge(l.id, l.zahlen).catch(() => {});
    }

    async ueberdenke(id: string) {
      if (this.ueberLaeuft) return;
      this.ueberLaeuft = true;
      let hatteRuhe = this.ruheStopp();
      this.logge();
      meldeUeber({ laeuft: true, anmerkungen: 0, vorschlaege: 0, fehler: null });
      try {
        // Both `schreiben_ki` and `schreiben_ueberdenken` share the backend's tutor lock.
        if (this.kiLauf) await this.kiLauf;
        if (aktiv !== this) {
          meldeUeber({ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: null });
          return;
        }
        hatteRuhe = this.ruheStopp() || hatteRuhe;
        const text = this.text;
        const r = await schreibenUeberdenken(id, text, gesetzteCoachQualitaet());
        if (aktiv !== this) {
          meldeUeber({ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: null });
          return;
        }
        if (r.fehler || !r.ergebnis) return this.meldeStand(false, r.fehler ?? "Es kam keine Antwort.");
        // The places belong to the text that was read.
        if (this.text !== text) return this.meldeStand(false, "Der Text hat sich geändert. Überdenke noch einmal.");
        const e = r.ergebnis;
        const docLen = this.view.state.doc.length;
        const gueltig = e.anmerkungen
          .map((a) => ({
            from: Math.max(0, Math.min(a.at, docLen)),
            to: Math.max(0, Math.min(a.at + a.len, docLen)),
            was: a.was,
            warum: a.warum,
            tun: a.tun,
            fassung: a.fassung,
          }))
          .filter((a) => a.to > a.from);
        this.rep = null;
        this.lauf = {
          id,
          zahlen: { anmerkungen: gueltig.length, vorschlaege: e.verschiebungen.length, angenommen: 0, abgelehnt: 0, selbstGeloest: 0 },
        };
        this.eigenDispatch({
          effects: [
            setzeTipp.of(null),
            setzeAnmerkungen.of(gueltig),
            setzeVorschlaege.of(e.verschiebungen),
          ],
        });
        this.warteAufJaNein();
        this.meldeStand();
      } catch (err) {
        if (aktiv === this) this.meldeStand(false, String(err));
      } finally {
        this.ueberLaeuft = false;
        if (aktiv === this) {
          if (this.kiNachholen) {
            this.kiNachholen = false;
            if (this.idle) this.kiRunden(this.text);
          } else if (hatteRuhe && !this.idle && this.ruhe === 0) {
            this.ruheStart();
          }
        }
      }
    }

    eigenDispatch(spec: Parameters<EditorView["dispatch"]>[0]) {
      this.eigen = true;
      try {
        this.view.dispatch(spec);
      } finally {
        this.eigen = false;
      }
    }

    /** The proposal Ja and Nein are about: the one jumped to, else the first. */
    aktuellerVorschlag(): Vor | undefined {
      const l = this.view.state.field(vorschlagFeld);
      return (this.rep?.vorschlag ? l.find((v) => v.von === this.rep!.start) : undefined) ?? l[0];
    }

    /** The first proposal waits for his answer, its reason standing under the place it goes to. */
    warteAufJaNein() {
      const v = this.view.state.field(vorschlagFeld)[0];
      this.vorschlagAktiv = !!v;
      this.eigenDispatch({
        effects: setzeGrund.of(v ? { pos: v.nach, text: vorschlagText(v, jaTaste().label, neinTaste().label) } : null),
      });
    }

    /** Ja: the sentence goes to its new place in one step, so Ctrl+Z brings it back. */
    async verschiebe() {
      const v = this.aktuellerVorschlag();
      if (!v) return;
      const aenderung = verschiebung(this.text, v);
      this.rep = null;
      if (aenderung) {
        const tr = this.view.state.update({
          changes: aenderung,
          effects: [entferneVorschlag.of(v.von), setzeTipp.of(null), EditorView.scrollIntoView(v.nach, { y: "center" })],
          userEvent: "move",
        });
        // Where the sentence stands now, and what now follows the gap it left.
        const geloescht = aenderung[0] as { to: number };
        const stellen = [tr.changes.mapPos(v.nach, -1) + 1, tr.changes.mapPos(geloescht.to, 1)];
        this.eigen = true;
        try {
          this.view.dispatch(tr);
        } finally {
          this.eigen = false;
        }
        if (this.lauf) this.lauf.zahlen.angenommen++;
        if (v.wort) meldeWortVorschlag(v.satz, true);
        // A word moves inside its sentence: no sentence opens anew.
        if (!v.wort) void this.anschlussPruefen(stellen);
      } else {
        // The text is no longer what the AI read there: nothing moves.
        this.eigenDispatch({ effects: [entferneVorschlag.of(v.von), setzeTipp.of(null)] });
      }
      this.warteAufJaNein();
      this.meldeStand();
      this.plane(true);
    }

    /**
     * After a move, a sentence that opens with a leaning word („Daher …“) may no longer fit what
     * stands before it: the spot gets a remark. Decided by the core's fixed list, not by the AI.
     */
    async anschlussPruefen(stellen: number[]) {
      const text = this.text;
      try {
        const a = await schreibenAnschluss(text, stellen);
        if (aktiv !== this || this.text !== text || a.length === 0) return;
        const alt = this.view.state.field(anmerkungFeld);
        const neu = a.map(anschlussAnmerkung).filter((n) => !alt.some((x) => x.from === n.from));
        if (neu.length === 0) return;
        this.eigenDispatch({ effects: setzeAnmerkungen.of([...alt, ...neu]) });
        if (this.lauf) this.lauf.zahlen.anmerkungen += neu.length;
        this.meldeStand();
      } catch {
        // No remark without an answer; the move stays.
      }
    }

    /** Nein: everything stays as it is. */
    lasse() {
      const v = this.aktuellerVorschlag();
      if (!v) return;
      this.rep = null;
      if (v.wort) {
        this.wortNein.add(wortSchluessel(v));
        meldeWortVorschlag(v.satz, false);
      }
      this.eigenDispatch({ effects: [entferneVorschlag.of(v.von), setzeTipp.of(null)] });
      if (this.lauf) this.lauf.zahlen.abgelehnt++;
      this.warteAufJaNein();
      this.meldeStand();
    }

    /** „Ja“ at a misspelled word: it is right; it joins the own words and the mark is gone. */
    async wortStimmt() {
      const r = this.rep;
      if (!r || r.art !== "wort" || this.beschaeftigt) return;
      this.beschaeftigt = true;
      meldeWortFehler(null);
      const wort = reparaturText(r, this.text);
      const lauf = schreibenEigenesWort(wort, true);
      this.wortLauf = lauf;
      try {
        try {
          await lauf;
        } catch (err) {
          // Not saved: the mark stays, he can press again; tell the line why.
          meldeWortFehler(String(err));
          return;
        } finally {
          if (this.wortLauf === lauf) this.wortLauf = null;
        }
        if (this.rep === r) {
          this.rep = null;
          this.view.dispatch({
            selection: { anchor: Math.min(heimNach(r, wort.length), this.view.state.doc.length) },
            effects: setzeTipp.of(null),
          });
        }
        clearTimeout(this.uhr);
        if (!this.rep) await this.pruefe();
        else this.plane(true);
      } finally {
        this.beschaeftigt = false;
      }
    }

    taste(e: KeyboardEvent): boolean {
      if (e.isComposing || istAltGr(e) || aus() || this.view.state.readOnly) return false;
      const sprung = istSprung(e, sprungTaste());
      const r = this.rep;
      // A proposed move: Ja moves the sentence, Nein leaves everything (also Esc, as set).
      if (this.vorschlagAktiv || r?.vorschlag) {
        const ja = istSprung(e, jaTaste());
        if (ja || istSprung(e, neinTaste())) {
          void (ja ? this.verschiebe() : this.lasse());
          e.preventDefault();
          return true;
        }
      }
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
      this.logge();
      this.stopEinstellung();
      clearTimeout(this.uhr);
      this.ruheStopp();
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
      schnellFeld,
      tippFeld,
      anmerkungFeld,
      vorschlagFeld,
      grundFeld,
      linie,
      // The key handler runs before every other keymap (Enter, Esc of the note page).
      Prec.highest(plugin),
      // With the coach on, the browser's spelling would draw a second underline (feature 2).
      Prec.highest(EditorView.contentAttributes.of(() => (aus() ? null : { spellcheck: "false" }))),
    ],
    async springe() {
      const c = aktiv;
      if (!c) return false;
      const gesprungen = await c.springe(Boolean(c.rep && !c.rep.typed));
      if (gesprungen && c.rep && !c.view.state.readOnly) c.view.focus();
      return gesprungen;
    },
    async ueberdenke(id) {
      await aktiv?.ueberdenke(id);
    },
    async wortStimmt() {
      await aktiv?.wortStimmt();
    },
    setzeStufe(s) {
      stufe = s;
      meldeWortFehler(null);
      const c = aktiv;
      if (!c) return;
      c.rep = null;
      c.kiFehlerBei = null;
      c.view.dispatch({ effects: s === "schnell" ? setzeTipp.of(null) : [setzeTipp.of(null), leereSchnell.of(null)] });
      c.plane(true);
      c.ruheStart();
    },
  };
}
