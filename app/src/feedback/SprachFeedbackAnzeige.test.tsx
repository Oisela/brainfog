// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SprachFeedbackAnzeige } from "./SprachFeedbackAnzeige";
import { neuesSprachFeedback } from "./sprachFeedback";

vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => <span data-testid="pegel" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function erstelleSf() {
  return neuesSprachFeedback({
    api: {
      start: vi.fn(async () => {}),
      schnitt: vi.fn(async () => ""),
      stopp: vi.fn(async () => "text"),
      abbruch: vi.fn(async () => {}),
    },
    jetzt: () => Date.now(),
    beobachte: () => () => {},
    sende: vi.fn(async () => {}),
    entwurf: { lies: () => null, schreib: () => {}, loesche: () => {} },
    markeText: () => "MARKE | Ansicht: tutor",
  });
}

describe("SprachFeedbackAnzeige (#2251)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("renders a lightweight Marke button while recording and updates the count on click", async () => {
    const sf = erstelleSf();
    const markeSpy = vi.spyOn(sf, "marke");
    await act(async () => root.render(<SprachFeedbackAnzeige sf={sf} />));
    await act(async () => sf.starte());

    const knopf = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Marke"));
    expect(knopf).toBeDefined();
    expect(knopf?.textContent).toContain("Alt+K");

    await act(async () => knopf!.click());
    expect(markeSpy).toHaveBeenCalledTimes(1);
    expect(knopf?.textContent).toContain("Marke (1)");
  });

  it("triggers marke() via Alt+K while recording, ignores inputs/textareas/non-recording and Alt+Shift+M (#2466)", async () => {
    const sf = erstelleSf();
    const markeSpy = vi.spyOn(sf, "marke");
    await act(async () => root.render(<SprachFeedbackAnzeige sf={sf} />));

    // Not recording yet: hotkey must not fire.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(markeSpy).not.toHaveBeenCalled();

    await act(async () => sf.starte());

    // Normal target: hotkey fires and calls preventDefault.
    const ev = new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      window.dispatchEvent(ev);
    });
    expect(markeSpy).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);

    // Must NOT trigger inside <input>, <textarea>, or contenteditable.
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    box.append(input, textarea, editable);

    for (const el of [input, textarea, editable]) {
      const feldEv = new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true });
      await act(async () => {
        el.dispatchEvent(feldEv);
      });
      expect(feldEv.defaultPrevented).toBe(false);
    }
    expect(markeSpy).toHaveBeenCalledTimes(1);

    // Alt+Shift+M (Windows layout switch), Alt+M, Ctrl+Shift+M, and Windows AltGr (Ctrl+Alt+K) must NOT trigger marke().
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", altKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
    });
    expect(markeSpy).toHaveBeenCalledTimes(1);
  });
});
