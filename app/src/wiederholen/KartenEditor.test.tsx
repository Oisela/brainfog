// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KartenEntwurf } from "./api";
import { KartenEditor } from "./KartenEditor";

vi.mock("../notizen/SeitenEditor", () => ({
  default: ({
    anfang,
    bereich,
    onAendern,
  }: {
    anfang: string;
    bereich: string;
    onAendern: (t: string) => void;
  }) => <textarea aria-label={bereich} defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ENTWURF: KartenEntwurf = {
  id: "K1",
  felder: [{ name: "frage", titel: "Frage", wert: "Was ist Entropie?" }],
  gesperrt: null,
  stand: "s1",
};

describe("KartenEditor", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    el.remove();
  });

  it("ignores Escape and Ctrl+S during IME composition (isComposing or keyCode 229)", async () => {
    const speichern = vi.fn();
    const onSchliessen = vi.fn();

    await act(async () => {
      root.render(
        <KartenEditor
          api={{
            entwurf: vi.fn(async () => ENTWURF),
            speichern,
          }}
          karte="K1"
          onGespeichert={vi.fn()}
          onSchliessen={onSchliessen}
        />,
      );
    });
    await vi.dynamicImportSettled();
    await act(async () => {
      await Promise.resolve();
    });

    // Unchanged editor: IME Escape must not close.
    const escComposing = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    await act(async () => {
      window.dispatchEvent(escComposing);
    });
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(escComposing.defaultPrevented).toBe(false);

    const escKeyCode229 = new KeyboardEvent("keydown", {
      key: "Escape",
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(escKeyCode229);
    });
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(escKeyCode229.defaultPrevented).toBe(false);

    // Dirty editor: IME Escape must not show discard prompt, IME Ctrl+S must not save.
    const feld = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Frage"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Geändert");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true, isComposing: true }));
    });
    expect(el.querySelector('[role="status"]')).toBeNull();
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(speichern).not.toHaveBeenCalled();

    // Regular Escape shows discard prompt first, second Escape closes.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(el.querySelector('[role="status"]')?.textContent).toContain("Nicht gespeichert");
    expect(onSchliessen).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });
});
