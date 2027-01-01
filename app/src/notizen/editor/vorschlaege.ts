// Suggestions over the MCP bridge in the editor of a note (docs/format/notiz-vorschlaege.md).
//
// Where an anchor stands is decided in lern-core, for the text the editor had when it asked; the
// answer may come back after more typing. So every position here belongs to a snapshot, and the
// changes since then map it into the current text, the way CodeMirror maps its own selections.
// Taking a suggestion is one transaction: Ctrl+Z undoes it like typing, and the usual saving
// writes it with its state check.

import { ChangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { leseAppSprache, uebersetze } from "../../einstellungen/appSprache";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  showTooltip,
  type DecorationSet,
  type Tooltip,
} from "@codemirror/view";
import { istKommentarTaste } from "../../layout/tastatur";
import { formelTeile, renderFormel } from "../../markdown/render";

/** One open suggestion or comment with its place in the text of a snapshot (UTF-16, as JS counts). */
export interface Markierung {
  id: string;
  art: "vorschlag" | "kommentar";
  von: number;
  bis: number;
  /** What the suggestion puts in place of `von..bis`; `null` for a comment. */
  ersatz: string | null;
  /** The reason of a suggestion, the text of a comment. */
  text: string;
  /** Short label for the tooltip, e.g. "Korrektur · Claude". */
  titel: string;
}

/** What the buttons of the tooltip do; the panel sets them. */
export interface VorschlagAktionen {
  annehmen: (id: string) => void;
  ablehnen: (id: string) => void;
  antworten: (id: string) => void;
}

/** The editor's text at one moment; positions that refer to it can be brought up to date. */
export interface Schnappschuss {
  text: string;
  nr: number;
}

/** What it takes to put a taken suggestion back, whatever was typed since. */
export interface Rueckweg {
  nr: number;
  umkehr: ChangeSet;
}

export interface Ersetzung {
  id: string;
  von: number;
  bis: number;
  ersatz: string;
}

export interface VorschlagSteuerung {
  /** Goes into the editor's extensions; marks, tooltip and the link to this object. */
  erweiterung: Extension;
  /** The text right now, `null` while no editor shows it. */
  schnappschuss(): Schnappschuss | null;
  /** Current non-empty text selection in UTF-16 offsets, or `null` if nothing is selected. */
  auswahl(): { von: number; bis: number; text: string } | null;
  /** Vertical offset (px) of `pos` relative to the editor top, for aligning margin cards. */
  stelleY(pos: number): number | null;
  /** Currently focused mark ID, if any. */
  aktiv(): string | null;
  /** Shows these marks; their positions refer to `s`. */
  zeige(marken: readonly Markierung[], s: Schnappschuss): void;
  /** Highlights a draft selection while composing a new comment; `null` clears it. */
  setzeEntwurf(bereich: { von: number; bis: number } | null): void;
  /** Applies the changes of taking suggestions (positions in `s`) as one step of the history. */
  anwenden(ersetzungen: readonly Ersetzung[], s: Schnappschuss): Rueckweg | null;
  /** Puts the text of `anwenden` back, as a new step: the learner may have typed since. */
  zuruecknehmen(r: Rueckweg): boolean;
  setzeAktionen(a: VorschlagAktionen | null): void;
  /** Callback for the AltGr-safe `Alt+C` comment shortcut inside the editor. */
  setzeKuerzel(f: (() => void) | null): void;
  /** Called after every change of the text and when an editor comes or goes. */
  beiAenderung(f: () => void): () => void;
  /** Called whenever the active mark changes (click on highlight, Escape, or `waehle`). */
  beiAktiv(f: (id: string | null) => void): () => void;
  /** Opens the tooltip/focus of one mark and scrolls to it; `null` closes it. */
  waehle(id: string | null): void;
}

export { istKommentarTaste as istKommentarKuerzel };

// Enough for a long pause in typing; a snapshot older than that is simply asked for again.
const MAX_AENDERUNGEN = 500;

const setzeMarken = StateEffect.define<Markierung[]>();
const entferne = StateEffect.define<readonly string[]>();
const aktivSetzen = StateEffect.define<string | null>();
const entwurfSetzen = StateEffect.define<{ von: number; bis: number } | null>();

interface MarkenStand {
  marken: Markierung[];
  aktiv: string | null;
  entwurf: { von: number; bis: number } | null;
}

/**
 * Fills `el` with `text`, its `$…$` set as formulas like in the reading view. KaTeX escapes what
 * it does not understand; should it still throw, the formula stays as its source.
 */
export function mitFormeln(el: HTMLElement, text: string): HTMLElement {
  for (const t of formelTeile(text)) {
    if (!t.formel) {
      el.append(t.wert);
      continue;
    }
    const f = document.createElement("span");
    try {
      f.innerHTML = renderFormel(t.wert, false);
    } catch {
      f.textContent = `$${t.wert}$`;
    }
    el.append(f);
  }
  return el;
}

class ErsatzWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly ersatz: string,
  ) {
    super();
  }
  eq(o: ErsatzWidget) {
    return o.id === this.id && o.ersatz === this.ersatz;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-vorschlag-neu";
    s.dataset.vorschlag = this.id;
    return mitFormeln(s, this.ersatz);
  }
  // The click on the replacement has to reach the editor, it opens the tooltip.
  ignoreEvent() {
    return false;
  }
}

const markenFeld = StateField.define<MarkenStand>({
  create: () => ({ marken: [], aktiv: null, entwurf: null }),
  update(stand, tr) {
    let { marken, aktiv, entwurf } = stand;
    if (tr.docChanged) {
      marken = marken.map((m) => {
        const von = tr.changes.mapPos(m.von, 1);
        return { ...m, von, bis: Math.max(von, tr.changes.mapPos(m.bis, -1)) };
      });
      if (entwurf) {
        const von = tr.changes.mapPos(entwurf.von, 1);
        entwurf = { von, bis: Math.max(von, tr.changes.mapPos(entwurf.bis, -1)) };
      }
    }
    for (const e of tr.effects) {
      if (e.is(setzeMarken)) marken = e.value;
      else if (e.is(entferne)) marken = marken.filter((m) => !e.value.includes(m.id));
      else if (e.is(aktivSetzen)) aktiv = e.value;
      else if (e.is(entwurfSetzen)) entwurf = e.value;
    }
    if (aktiv !== null && !marken.some((m) => m.id === aktiv)) aktiv = null;
    return marken === stand.marken && aktiv === stand.aktiv && entwurf === stand.entwurf
      ? stand
      : { marken, aktiv, entwurf };
  },
  provide: (f) =>
    EditorView.decorations.from(f, (stand): DecorationSet => {
      const teile = [];
      for (const m of stand.marken) {
        const aktiv = m.id === stand.aktiv ? " cm-vorschlag-aktiv" : "";
        const klasse = (m.art === "vorschlag" ? "cm-vorschlag-alt" : "cm-vorschlag-kommentar") + aktiv;
        if (m.bis > m.von) {
          teile.push(Decoration.mark({ class: klasse, attributes: { "data-vorschlag": m.id } }).range(m.von, m.bis));
        }
        if (m.art === "vorschlag" && m.ersatz) {
          teile.push(Decoration.widget({ widget: new ErsatzWidget(m.id, m.ersatz), side: 1 }).range(m.bis));
        }
      }
      if (stand.entwurf && stand.entwurf.bis > stand.entwurf.von) {
        teile.push(
          Decoration.mark({ class: "cm-vorschlag-kommentar cm-vorschlag-entwurf" }).range(
            stand.entwurf.von,
            stand.entwurf.bis,
          ),
        );
      }
      return Decoration.set(teile, true);
    }),
});

/** The marks the editor shows right now, positions in its current text. For tests and the panel. */
export function markenIn(view: EditorView): readonly Markierung[] {
  return view.state.field(markenFeld, false)?.marken ?? [];
}

const aussehen = EditorView.baseTheme({
  ".cm-vorschlag-alt": {
    textDecoration: "line-through",
    textDecorationColor: "var(--muted)",
    color: "var(--muted)",
    cursor: "pointer",
  },
  ".cm-vorschlag-neu": {
    color: "var(--accent)",
    backgroundColor: "var(--accent-soft)",
    borderRadius: "var(--r-xs)",
    padding: "0 2px",
    marginLeft: "2px",
    whiteSpace: "pre-wrap",
    cursor: "pointer",
  },
  ".cm-vorschlag-kommentar": {
    backgroundColor: "color-mix(in srgb, var(--pdf-marke) 28%, transparent)",
    borderBottom: "2px solid color-mix(in srgb, var(--farbe-hilfe) 60%, transparent)",
    borderRadius: "2px",
    cursor: "pointer",
  },
  ".cm-vorschlag-kommentar.cm-vorschlag-aktiv, .cm-vorschlag-entwurf": {
    backgroundColor: "color-mix(in srgb, var(--pdf-marke) 50%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--farbe-hilfe) 80%, transparent)",
    borderRadius: "var(--r-xs)",
  },
  ".cm-vorschlag-aktiv": { outline: "1px solid var(--accent)", borderRadius: "var(--r-xs)" },
  ".cm-tooltip.cm-vorschlag-tipp": {
    padding: "var(--s2) var(--s3)",
    maxWidth: "24em",
    fontFamily: "var(--sans)",
    fontSize: "var(--t-s)",
  },
  ".cm-vorschlag-tipp p": { margin: "0 0 var(--s2)" },
  ".cm-vorschlag-tipp .cm-vorschlag-knoepfe": { display: "flex", gap: "var(--s2)", flexWrap: "wrap" },
});

/** A controller per page: the editor reports to it, the panel talks to the editor through it. */
export function vorschlagSteuerung(): VorschlagSteuerung {
  let view: EditorView | null = null;
  let aktionen: VorschlagAktionen | null = null;
  let kuerzel: (() => void) | null = null;
  const hoerer = new Set<() => void>();
  const aktivHoerer = new Set<(id: string | null) => void>();
  // Every change of the text since the editor started, the oldest dropped; `basis` counts them.
  let aenderungen: ChangeSet[] = [];
  let basis = 0;

  const melde = () => hoerer.forEach((f) => f());
  const meldeAktiv = (id: string | null) => aktivHoerer.forEach((f) => f(id));

  /** The changes since snapshot `nr`, composed; `null` if they are gone. */
  function seit(nr: number): ChangeSet | null {
    if (!view || nr < basis || nr > basis + aenderungen.length) return null;
    let alle = ChangeSet.empty(view.state.doc.length);
    const teil = aenderungen.slice(nr - basis);
    if (teil.length > 0) {
      alle = teil[0];
      for (const c of teil.slice(1)) alle = alle.compose(c);
    }
    return alle;
  }

  const verbindung = ViewPlugin.define((v) => {
    view = v;
    aenderungen = [];
    basis = 0;
    queueMicrotask(melde);
    return {
      update(u) {
        if (!u.docChanged) return;
        aenderungen.push(u.changes);
        if (aenderungen.length > MAX_AENDERUNGEN) {
          aenderungen.shift();
          basis++;
        }
        melde();
      },
      destroy() {
        if (view === v) view = null;
        melde();
      },
    };
  });

  function tippFuer(m: Markierung): HTMLElement {
    const dom = document.createElement("div");
    dom.className = "cm-vorschlag-tipp";
    dom.dataset.testid = "vorschlag-tipp";
    const kopf = document.createElement("p");
    kopf.className = "klein gedaempft";
    kopf.textContent = m.titel;
    const text = mitFormeln(document.createElement("p"), m.text);
    const knoepfe = document.createElement("div");
    knoepfe.className = "cm-vorschlag-knoepfe";
    const knopf = (wort: string, tu: (id: string) => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = wort;
      // mousedown would move the cursor first and close the tooltip under the click.
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        view?.dispatch({ effects: aktivSetzen.of(null) });
        tu(m.id);
      });
      knoepfe.append(b);
    };
    if (aktionen) {
      const a = aktionen;
      const sprache = leseAppSprache();
      if (m.art === "vorschlag") knopf(uebersetze(sprache, "Annehmen", "Accept"), a.annehmen);
      knopf(
        m.art === "vorschlag"
          ? uebersetze(sprache, "Ablehnen", "Decline")
          : uebersetze(sprache, "Erledigt", "Resolve"),
        a.ablehnen,
      );
      knopf(uebersetze(sprache, "Antworten", "Reply"), a.antworten);
    }
    dom.append(kopf, text, knoepfe);
    return dom;
  }

  const tipp = showTooltip.compute([markenFeld], (state): Tooltip | null => {
    const { marken, aktiv } = state.field(markenFeld);
    const m = marken.find((x) => x.id === aktiv);
    if (!m) return null;
    // When margin comments handle comment clicks, only show the inline tooltip for diff suggestions.
    if (m.art === "kommentar" && aktivHoerer.size > 0) return null;
    return { pos: m.von, above: true, create: () => ({ dom: tippFuer(m) }) };
  });

  const klick = EditorView.domEventHandlers({
    mousedown(e, v) {
      const ziel = (e.target as Element | null)?.closest?.("[data-vorschlag]");
      const id = ziel?.getAttribute("data-vorschlag") ?? null;
      const jetzt = v.state.field(markenFeld).aktiv;
      if (id !== jetzt) {
        v.dispatch({ effects: aktivSetzen.of(id) });
        meldeAktiv(id);
      } else if (id !== null) {
        meldeAktiv(id);
      }
      return false;
    },
    keydown(e) {
      if (kuerzel && istKommentarTaste(e)) {
        e.preventDefault();
        kuerzel();
        return true;
      }
      return false;
    },
  });

  const schliessen = keymap.of([
    {
      key: "Escape",
      run: (v) => {
        if (v.state.field(markenFeld).aktiv === null) return false;
        v.dispatch({ effects: aktivSetzen.of(null) });
        meldeAktiv(null);
        return true;
      },
    },
  ]);

  return {
    erweiterung: [markenFeld, verbindung, tipp, klick, schliessen, aussehen],

    schnappschuss() {
      return view ? { text: view.state.doc.toString(), nr: basis + aenderungen.length } : null;
    },

    auswahl() {
      if (!view) return null;
      const { from, to } = view.state.selection.main;
      if (from === to) return null;
      return { von: Math.min(from, to), bis: Math.max(from, to), text: view.state.doc.toString() };
    },

    stelleY(pos) {
      if (!view) return null;
      const sicher = Math.max(0, Math.min(pos, view.state.doc.length));
      try {
        const coords = view.coordsAtPos(sicher);
        if (coords) {
          const domTop = view.dom.getBoundingClientRect().top;
          return Math.max(0, Math.round(coords.top - domTop));
        }
      } catch {
        // Fallback below for headless DOM environments.
      }
      try {
        return Math.max(0, Math.round(view.lineBlockAt(sicher).top));
      } catch {
        return 0;
      }
    },

    aktiv() {
      return view?.state.field(markenFeld, false)?.aktiv ?? null;
    },

    zeige(marken, s) {
      const m = seit(s.nr);
      if (!view || !m) return;
      const neu = marken.map((x) => {
        const von = m.mapPos(x.von, 1);
        return { ...x, von, bis: Math.max(von, m.mapPos(x.bis, -1)) };
      });
      view.dispatch({ effects: setzeMarken.of(neu) });
    },

    setzeEntwurf(bereich) {
      if (!view) return;
      view.dispatch({ effects: entwurfSetzen.of(bereich) });
    },

    anwenden(ersetzungen, s) {
      const m = seit(s.nr);
      if (!view || !m || ersetzungen.length === 0) return null;
      for (const e of ersetzungen) {
        if (e.von < 0 || e.bis > s.text.length || e.von > e.bis) return null;
        const von = m.mapPos(e.von, 1);
        const bis = m.mapPos(e.bis, -1);
        if (von > bis || view.state.sliceDoc(von, bis) !== s.text.slice(e.von, e.bis)) return null;
      }
      let roh: ChangeSet;
      try {
        roh = ChangeSet.of(
          ersetzungen.map((e) => ({ from: e.von, to: e.bis, insert: e.ersatz })),
          s.text.length,
        );
      } catch {
        return null;
      }
      const changes = roh.map(m);
      const vorher = view.state.doc;
      view.dispatch({
        changes,
        userEvent: "input.vorschlag",
        effects: entferne.of(ersetzungen.map((e) => e.id)),
      });
      return { nr: basis + aenderungen.length, umkehr: changes.invert(vorher) };
    },

    zuruecknehmen(r) {
      const m = seit(r.nr);
      if (!view || !m) return false;
      view.dispatch({ changes: r.umkehr.map(m), userEvent: "input.vorschlag" });
      return true;
    },

    setzeAktionen(a) {
      aktionen = a;
    },

    setzeKuerzel(f) {
      kuerzel = f;
    },

    beiAenderung(f) {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },

    beiAktiv(f) {
      aktivHoerer.add(f);
      return () => aktivHoerer.delete(f);
    },

    waehle(id) {
      if (!view) return;
      const m = view.state.field(markenFeld).marken.find((x) => x.id === id);
      view.dispatch({
        effects: m ? [aktivSetzen.of(id), EditorView.scrollIntoView(m.von, { y: "center" })] : aktivSetzen.of(null),
      });
      meldeAktiv(m ? id : null);
    },
  };
}
