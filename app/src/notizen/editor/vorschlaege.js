// Suggestions over the MCP bridge in the editor of a note (docs/format/notiz-vorschlaege.md).
//
// Where an anchor stands is decided in lern-core, for the text the editor had when it asked; the
// answer may come back after more typing. So every position here belongs to a snapshot, and the
// changes since then map it into the current text, the way CodeMirror maps its own selections.
// Taking a suggestion is one transaction: Ctrl+Z undoes it like typing, and the usual saving
// writes it with its state check.
import { ChangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, showTooltip, } from "@codemirror/view";
import { formelTeile, renderFormel } from "../../markdown/render";
// Enough for a long pause in typing; a snapshot older than that is simply asked for again.
const MAX_AENDERUNGEN = 500;
const setzeMarken = StateEffect.define();
const entferne = StateEffect.define();
const aktivSetzen = StateEffect.define();
/**
 * Fills `el` with `text`, its `$…$` set as formulas like in the reading view. KaTeX escapes what
 * it does not understand; should it still throw, the formula stays as its source.
 */
export function mitFormeln(el, text) {
    for (const t of formelTeile(text)) {
        if (!t.formel) {
            el.append(t.wert);
            continue;
        }
        const f = document.createElement("span");
        try {
            f.innerHTML = renderFormel(t.wert, false);
        }
        catch {
            f.textContent = `$${t.wert}$`;
        }
        el.append(f);
    }
    return el;
}
class ErsatzWidget extends WidgetType {
    id;
    ersatz;
    constructor(id, ersatz) {
        super();
        this.id = id;
        this.ersatz = ersatz;
    }
    eq(o) {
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
const markenFeld = StateField.define({
    create: () => ({ marken: [], aktiv: null }),
    update(stand, tr) {
        let { marken, aktiv } = stand;
        if (tr.docChanged) {
            marken = marken.map((m) => {
                const von = tr.changes.mapPos(m.von, 1);
                return { ...m, von, bis: Math.max(von, tr.changes.mapPos(m.bis, -1)) };
            });
        }
        for (const e of tr.effects) {
            if (e.is(setzeMarken))
                marken = e.value;
            else if (e.is(entferne))
                marken = marken.filter((m) => !e.value.includes(m.id));
            else if (e.is(aktivSetzen))
                aktiv = e.value;
        }
        if (aktiv !== null && !marken.some((m) => m.id === aktiv))
            aktiv = null;
        return marken === stand.marken && aktiv === stand.aktiv ? stand : { marken, aktiv };
    },
    provide: (f) => EditorView.decorations.from(f, (stand) => {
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
        return Decoration.set(teile, true);
    }),
});
/** The marks the editor shows right now, positions in its current text. For tests and the panel. */
export function markenIn(view) {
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
        textDecoration: "underline",
        textDecorationStyle: "dotted",
        textDecorationColor: "var(--accent)",
        textUnderlineOffset: "3px",
        cursor: "pointer",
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
export function vorschlagSteuerung() {
    let view = null;
    let aktionen = null;
    const hoerer = new Set();
    // Every change of the text since the editor started, the oldest dropped; `basis` counts them.
    let aenderungen = [];
    let basis = 0;
    const melde = () => hoerer.forEach((f) => f());
    /** The changes since snapshot `nr`, composed; `null` if they are gone. */
    function seit(nr) {
        if (!view || nr < basis || nr > basis + aenderungen.length)
            return null;
        let alle = ChangeSet.empty(view.state.doc.length);
        const teil = aenderungen.slice(nr - basis);
        if (teil.length > 0) {
            alle = teil[0];
            for (const c of teil.slice(1))
                alle = alle.compose(c);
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
                if (!u.docChanged)
                    return;
                aenderungen.push(u.changes);
                if (aenderungen.length > MAX_AENDERUNGEN) {
                    aenderungen.shift();
                    basis++;
                }
                melde();
            },
            destroy() {
                if (view === v)
                    view = null;
                melde();
            },
        };
    });
    function tippFuer(m) {
        const dom = document.createElement("div");
        dom.className = "cm-vorschlag-tipp";
        dom.dataset.testid = "vorschlag-tipp";
        const kopf = document.createElement("p");
        kopf.className = "klein gedaempft";
        kopf.textContent = m.titel;
        const text = mitFormeln(document.createElement("p"), m.text);
        const knoepfe = document.createElement("div");
        knoepfe.className = "cm-vorschlag-knoepfe";
        const knopf = (wort, tu) => {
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
            if (m.art === "vorschlag")
                knopf("Annehmen", a.annehmen);
            knopf(m.art === "vorschlag" ? "Ablehnen" : "Erledigt", a.ablehnen);
            knopf("Antworten", a.antworten);
        }
        dom.append(kopf, text, knoepfe);
        return dom;
    }
    const tipp = showTooltip.compute([markenFeld], (state) => {
        const { marken, aktiv } = state.field(markenFeld);
        const m = marken.find((x) => x.id === aktiv);
        if (!m)
            return null;
        return { pos: m.von, above: true, create: () => ({ dom: tippFuer(m) }) };
    });
    const klick = EditorView.domEventHandlers({
        mousedown(e, v) {
            const ziel = e.target?.closest?.("[data-vorschlag]");
            const id = ziel?.getAttribute("data-vorschlag") ?? null;
            const jetzt = v.state.field(markenFeld).aktiv;
            if (id !== jetzt)
                v.dispatch({ effects: aktivSetzen.of(id) });
            return false;
        },
    });
    const schliessen = keymap.of([
        {
            key: "Escape",
            run: (v) => {
                if (v.state.field(markenFeld).aktiv === null)
                    return false;
                v.dispatch({ effects: aktivSetzen.of(null) });
                return true;
            },
        },
    ]);
    return {
        erweiterung: [markenFeld, verbindung, tipp, klick, schliessen, aussehen],
        schnappschuss() {
            return view ? { text: view.state.doc.toString(), nr: basis + aenderungen.length } : null;
        },
        zeige(marken, s) {
            const m = seit(s.nr);
            if (!view || !m)
                return;
            const neu = marken.map((x) => {
                const von = m.mapPos(x.von, 1);
                return { ...x, von, bis: Math.max(von, m.mapPos(x.bis, -1)) };
            });
            view.dispatch({ effects: setzeMarken.of(neu) });
        },
        anwenden(ersetzungen, s) {
            const m = seit(s.nr);
            if (!view || !m || ersetzungen.length === 0)
                return null;
            const roh = ChangeSet.of(ersetzungen.map((e) => ({ from: e.von, to: e.bis, insert: e.ersatz })), s.text.length);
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
            if (!view || !m)
                return false;
            view.dispatch({ changes: r.umkehr.map(m), userEvent: "input.vorschlag" });
            return true;
        },
        setzeAktionen(a) {
            aktionen = a;
        },
        beiAenderung(f) {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        waehle(id) {
            if (!view)
                return;
            const m = view.state.field(markenFeld).marken.find((x) => x.id === id);
            view.dispatch({
                effects: m ? [aktivSetzen.of(id), EditorView.scrollIntoView(m.von, { y: "center" })] : aktivSetzen.of(null),
            });
        },
    };
}
