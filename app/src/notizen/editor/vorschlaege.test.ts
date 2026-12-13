// @vitest-environment happy-dom
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markenIn, vorschlagSteuerung, type Markierung, type VorschlagSteuerung } from "./vorschlaege";

const TEXT = "Die Masse ist träge. Die Energie ist $E = mc^2$.";

let offen: EditorView[] = [];

function editor(text = TEXT): { view: EditorView; s: VorschlagSteuerung } {
  const s = vorschlagSteuerung();
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [history(), s.erweiterung] }) });
  offen.push(view);
  return { view, s };
}

function marke(id: string, wort: string, ersatz: string | null, text = TEXT): Markierung {
  const von = text.indexOf(wort);
  return { id, art: ersatz === null ? "kommentar" : "vorschlag", von, bis: von + wort.length, ersatz, text: "Weil.", titel: "Korrektur · Claude" };
}

afterEach(() => {
  offen.forEach((v) => v.destroy());
  offen = [];
  document.body.innerHTML = "";
});

describe("suggestions in the editor", () => {
  it("strikes the original, shows the replacement and underlines a comment", () => {
    const { view, s } = editor();
    const snap = s.schnappschuss()!;
    s.zeige([marke("V1", "träge", "schwer"), marke("K1", "Energie", null)], snap);
    const alt = view.dom.querySelector(".cm-vorschlag-alt");
    expect(alt?.textContent).toBe("träge");
    expect(view.dom.querySelector(".cm-vorschlag-neu")?.textContent).toBe("schwer");
    expect(view.dom.querySelector(".cm-vorschlag-kommentar")?.textContent).toBe("Energie");
    // Marks are no text: the document stays what the learner wrote.
    expect(view.state.doc.toString()).toBe(TEXT);
  });

  it("maps marks of an old snapshot into what was typed since", () => {
    const { view, s } = editor();
    const snap = s.schnappschuss()!;
    view.dispatch({ changes: { from: 0, insert: "Also: " } });
    s.zeige([marke("V1", "träge", "schwer")], snap);
    const [m] = markenIn(view);
    expect(view.state.sliceDoc(m.von, m.bis)).toBe("träge");
    view.dispatch({ changes: { from: 0, to: 6 } });
    const [n] = markenIn(view);
    expect(view.state.sliceDoc(n.von, n.bis)).toBe("träge");
  });

  it("takes a suggestion as one step: undo and taking back both restore the text", () => {
    const { view, s } = editor();
    const snap = s.schnappschuss()!;
    s.zeige([marke("V1", "träge", "schwer")], snap);
    const von = TEXT.indexOf("träge");
    const r = s.anwenden([{ id: "V1", von, bis: von + 5, ersatz: "schwer" }], snap)!;
    expect(view.state.doc.toString()).toBe(TEXT.replace("träge", "schwer"));
    expect(markenIn(view)).toEqual([]);
    undo(view);
    expect(view.state.doc.toString()).toBe(TEXT);

    // Taking back after more typing keeps what was typed.
    const snap2 = s.schnappschuss()!;
    const r2 = s.anwenden([{ id: "V1", von, bis: von + 5, ersatz: "schwer" }], snap2)!;
    view.dispatch({ changes: { from: view.state.doc.length, insert: " Ende." } });
    expect(s.zuruecknehmen(r2)).toBe(true);
    expect(view.state.doc.toString()).toBe(TEXT + " Ende.");
    expect(r.nr).toBeGreaterThan(snap.nr);
  });

  it("applies several changes of one text at once, after typing in between", () => {
    const { view, s } = editor();
    const snap = s.schnappschuss()!;
    view.dispatch({ changes: { from: 0, insert: ">> " } });
    const a = TEXT.indexOf("Masse");
    const b = TEXT.indexOf("Energie");
    s.anwenden(
      [
        { id: "V1", von: a, bis: a + 5, ersatz: "Trägheit" },
        { id: "V2", von: b, bis: b + 7, ersatz: "E" },
      ],
      snap,
    );
    expect(view.state.doc.toString()).toBe(">> Die Trägheit ist träge. Die E ist $E = mc^2$.");
  });

  it("opens the tooltip on click and its buttons call the panel", () => {
    const { view, s } = editor();
    const annehmen = vi.fn();
    const ablehnen = vi.fn();
    s.setzeAktionen({ annehmen, ablehnen, antworten: vi.fn() });
    s.zeige([marke("V1", "träge", "schwer"), marke("K1", "Energie", null)], s.schnappschuss()!);
    view.dom.querySelector(".cm-vorschlag-neu")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    const tipp = view.dom.querySelector("[data-testid=vorschlag-tipp]");
    expect(tipp?.textContent).toContain("Weil.");
    const knoepfe = [...tipp!.querySelectorAll("button")];
    expect(knoepfe.map((k) => k.textContent)).toEqual(["Annehmen", "Ablehnen", "Antworten"]);
    knoepfe[0].click();
    expect(annehmen).toHaveBeenCalledWith("V1");
    expect(view.dom.querySelector("[data-testid=vorschlag-tipp]")).toBeNull();

    s.waehle("K1");
    const k = view.dom.querySelector("[data-testid=vorschlag-tipp]")!;
    expect([...k.querySelectorAll("button")].map((x) => x.textContent)).toEqual(["Erledigt", "Antworten"]);
    k.querySelectorAll("button")[0].click();
    expect(ablehnen).toHaveBeenCalledWith("K1");
  });

  it("sets formulas of the replacement and the reason, a broken one stays its source", () => {
    const { view, s } = editor();
    const m = { ...marke("V1", "$E = mc^2$", String.raw`$E_0 = m c^2$ und $\frac{1$`), text: String.raw`Mit $\vb{p}$.` };
    s.zeige([m], s.schnappschuss()!);
    const neu = view.dom.querySelector(".cm-vorschlag-neu")!;
    expect(neu.querySelector(".katex")).not.toBeNull();
    expect(neu.textContent).toContain("und");
    expect(neu.textContent).not.toContain("$E_0");
    // The broken one shows its source instead of taking the editor down.
    expect(neu.querySelector(".katex-error")?.textContent).toContain(String.raw`\frac{1`);
    s.waehle("V1");
    const tipp = view.dom.querySelector("[data-testid=vorschlag-tipp]")!;
    expect(tipp.querySelector(".katex")).not.toBeNull();
    expect(tipp.textContent).not.toContain("$");
  });

  it("tells the panel about changes and works without an editor", async () => {
    const s = vorschlagSteuerung();
    expect(s.schnappschuss()).toBeNull();
    expect(s.anwenden([{ id: "V1", von: 0, bis: 1, ersatz: "x" }], { text: "a", nr: 0 })).toBeNull();
    const f = vi.fn();
    const weg = s.beiAenderung(f);
    const parent = document.createElement("div");
    const view = new EditorView({ parent, state: EditorState.create({ doc: "abc", extensions: [s.erweiterung] }) });
    await Promise.resolve();
    expect(f).toHaveBeenCalled();
    f.mockClear();
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(f).toHaveBeenCalledTimes(1);
    weg();
    view.destroy();
    expect(s.schnappschuss()).toBeNull();
  });

  it("refuses out-of-bounds or modified anchor spans instead of corrupting user edits", () => {
    const { view, s } = editor();
    const snap = s.schnappschuss()!;
    const von = TEXT.indexOf("träge");
    expect(s.anwenden([{ id: "OOB", von: -1, bis: 5, ersatz: "x" }], snap)).toBeNull();
    expect(s.anwenden([{ id: "OOB2", von: 0, bis: TEXT.length + 10, ersatz: "x" }], snap)).toBeNull();
    // User edits the target word before accepting the suggestion.
    view.dispatch({ changes: { from: von, to: von + 5, insert: "massiv" } });
    expect(s.anwenden([{ id: "V1", von, bis: von + 5, ersatz: "schwer" }], snap)).toBeNull();
    expect(view.state.doc.toString()).toBe(TEXT.replace("träge", "massiv"));
  });
});
