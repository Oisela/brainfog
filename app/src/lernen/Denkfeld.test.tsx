// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Denkfeld } from "./Denkfeld";

it("does not send on Enter or Ctrl+Enter during IME composition (isComposing or keyCode 229), but on a normal Enter (#2900)", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  const senden = vi.fn();
  try {
    await act(async () => root.render(<Denkfeld titel="Antwort" wert="Text" onWert={() => {}} onAbschicken={senden} enterSendet />));
    const feld = box.querySelector("textarea")!;
    const enter = async (mehr: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...mehr });
      await act(async () => void feld.dispatchEvent(e));
      return e.defaultPrevented;
    };
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      expect(await enter(ime)).toBe(false);
      expect(await enter({ ...ime, ctrlKey: true })).toBe(false);
    }
    expect(senden).not.toHaveBeenCalled();
    expect(await enter({})).toBe(true);
    expect(await enter({ ctrlKey: true })).toBe(true);
    expect(senden).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
});
