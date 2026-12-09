// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { beforeEach, describe, expect, it } from "vitest";
import { startStufe, merkeStartStufe, woerterText } from "./stufe";
import { textMelder } from "./textMelder";

beforeEach(() => localStorage.clear());

describe("Stufe und Wörter", () => {
  it("remembers the stage on this device, Wörter at first", () => {
    expect(startStufe()).toBe("woerter");
    merkeStartStufe("saetze");
    expect(startStufe()).toBe("saetze");
    localStorage.setItem("lern.schreiben.stufe", "quatsch");
    expect(startStufe()).toBe("woerter");
  });

  it("says the words, and without the references only when they differ", () => {
    expect(woerterText(null)).toBe("");
    expect(woerterText({ words: 1, without_references: 1 })).toBe("1 Wort");
    expect(woerterText({ words: 52, without_references: 52 })).toBe("52 Wörter");
    expect(woerterText({ words: 60, without_references: 52 })).toBe("60 Wörter, 52 ohne Literaturverzeichnis");
  });
});

describe("textMelder", () => {
  it("tells the text when the editor starts and after each change, not on a mere cursor move", () => {
    const gemeldet: string[] = [];
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "Ein Satz", extensions: [textMelder((t) => gemeldet.push(t))] }),
    });
    view.dispatch({ changes: { from: 8, insert: "." } });
    view.dispatch({ selection: { anchor: 0 } });
    expect(gemeldet).toEqual(["Ein Satz", "Ein Satz."]);
    view.destroy();
  });
});
