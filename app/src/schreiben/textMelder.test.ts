// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { textMelder } from "./textMelder";

describe("textMelder", () => {
  const melde = vi.fn<(text: string) => void>();
  let view: EditorView;

  beforeEach(() => {
    melde.mockClear();
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "Ein Satz\nNoch einer", extensions: [textMelder(melde)] }),
    });
  });
  afterEach(() => view.destroy());

  it("tells the initial text once when the editor starts", () => {
    expect(melde.mock.calls).toEqual([["Ein Satz\nNoch einer"]]);
  });

  it("tells the whole new text after each change", () => {
    melde.mockClear();
    view.dispatch({ changes: { from: 8, insert: "." } });
    view.dispatch({ changes: { from: 0, to: view.state.doc.length } });
    expect(melde.mock.calls).toEqual([["Ein Satz.\nNoch einer"], [""]]);
  });

  it("stays silent when only the cursor or the selection moves", () => {
    melde.mockClear();
    view.dispatch({ selection: { anchor: 3 } });
    view.dispatch({ selection: { anchor: 0, head: 8 } });
    expect(view.state.selection.main.head).toBe(8);
    expect(melde).not.toHaveBeenCalled();
  });
});
