// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkierEbene, rahmenZwischen, ZIEH_MIN } from "./MarkierEbene";
import { MARKIERUNGEN_MAX, type Markierung } from "./markierung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ptr(type: string, init: { clientX: number; clientY: number; button?: number }) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.clientX, clientY: init.clientY, button: init.button ?? 0 });
  return e;
}

describe("MarkierEbene", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  it("rahmenZwischen normalizes reverse drag coordinates", () => {
    expect(rahmenZwischen({ x: 200, y: 150 }, { x: 80, y: 50 })).toEqual({ x: 80, y: 50, b: 120, h: 100 });
  });

  it("pins clicked element, draws dragged frame, edits & deletes marks, and restores body overflow", () => {
    const ziel = document.createElement("button");
    ziel.textContent = "Speichern";
    ziel.getBoundingClientRect = () => ({ left: 40, top: 60, width: 100, height: 30, right: 140, bottom: 90, x: 40, y: 60, toJSON: () => {} });
    document.body.append(ziel);
    const origElementsFromPoint = (document as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;
    Object.defineProperty(document, "elementsFromPoint", {
      value: vi.fn(() => [ziel]),
      configurable: true,
    });
    try {

    const onFertig = vi.fn();
    let aktuell: Markierung[] = [];
    function Wrapper() {
      const [m, setM] = useState<Markierung[]>([]);
      aktuell = m;
      return <MarkierEbene markierungen={m} onAendere={setM} onFertig={onFertig} />;
    }

    document.body.style.overflow = "auto";
    act(() => root.render(<Wrapper />));
    expect(document.body.style.overflow).toBe("hidden");

    const flaeche = document.body.querySelector<HTMLElement>('[data-testid="markier-flaeche"]')!;

    // Non-left button press is ignored.
    act(() => {
      flaeche.dispatchEvent(ptr("pointerdown", { clientX: 50, clientY: 70, button: 2 }));
      flaeche.dispatchEvent(ptr("pointerup", { clientX: 50, clientY: 70, button: 2 }));
    });
    expect(aktuell).toHaveLength(0);

    // Click (< ZIEH_MIN) pins the element underneath and opens the comment textarea.
    act(() => {
      flaeche.dispatchEvent(ptr("pointerdown", { clientX: 50, clientY: 70 }));
    });
    act(() => {
      flaeche.dispatchEvent(ptr("pointerup", { clientX: 50 + ZIEH_MIN - 2, clientY: 70 }));
    });
    expect(aktuell).toHaveLength(1);
    const feld = document.body.querySelector<HTMLTextAreaElement>(".markier-feld textarea")!;
    expect(feld).not.toBeNull();

    // Enter without Shift closes the comment box; Shift+Enter keeps it open.
    act(() => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector(".markier-feld")).not.toBeNull();
    act(() => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector(".markier-feld")).toBeNull();

    // Drag (>= ZIEH_MIN) adds a frame mark.
    act(() => {
      flaeche.dispatchEvent(ptr("pointerdown", { clientX: 10, clientY: 10 }));
    });
    act(() => {
      flaeche.dispatchEvent(ptr("pointermove", { clientX: 110, clientY: 90 }));
    });
    act(() => {
      flaeche.dispatchEvent(ptr("pointerup", { clientX: 110, clientY: 90 }));
    });
    expect(aktuell).toHaveLength(2);
    expect(aktuell[1].rahmen).toEqual({ x: 10, y: 10, b: 100, h: 80 });

    // Deleting the active mark removes it.
    const loeschen = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Löschen")!;
    act(() => loeschen.click());
    expect(aktuell).toHaveLength(1);

    // Clicking "Fertig" ends marking.
    const fertig = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Fertig")!;
    act(() => fertig.click());
    expect(onFertig).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    expect(document.body.style.overflow).toBe("auto");
    } finally {
      if (origElementsFromPoint === undefined) {
        delete (document as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;
      } else {
        Object.defineProperty(document, "elementsFromPoint", { value: origElementsFromPoint, configurable: true });
      }
      ziel.remove();
    }
  });

  it("shows the limit hint once MARKIERUNGEN_MAX marks are present", () => {
    const voll: Markierung[] = Array.from({ length: MARKIERUNGEN_MAX }, (_, i) => ({
      nr: i + 1,
      rahmen: { x: 10, y: 10, b: 20, h: 20 },
      bereich: "test",
      element: "div",
      text: "",
    }));
    act(() => root.render(<MarkierEbene markierungen={voll} onAendere={vi.fn()} onFertig={vi.fn()} />));
    expect(document.body.textContent).toContain(`Höchstens ${MARKIERUNGEN_MAX} Markierungen.`);
  });

  it("batches drag frame updates into one requestAnimationFrame instead of re-rendering per pointermove (#3117)", () => {
    const rafQueue: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    globalThis.cancelAnimationFrame = () => {};
    try {
      act(() => root.render(<MarkierEbene markierungen={[]} onAendere={vi.fn()} onFertig={vi.fn()} />));
      const flaeche = document.body.querySelector<HTMLElement>('[data-testid="markier-flaeche"]')!;
      act(() => {
        flaeche.dispatchEvent(ptr("pointerdown", { clientX: 10, clientY: 10 }));
      });
      act(() => {
        flaeche.dispatchEvent(ptr("pointermove", { clientX: 40, clientY: 30 }));
        flaeche.dispatchEvent(ptr("pointermove", { clientX: 80, clientY: 60 }));
        flaeche.dispatchEvent(ptr("pointermove", { clientX: 120, clientY: 90 }));
      });
      expect(rafQueue).toHaveLength(1);
      expect(document.body.querySelector(".markier-zug")).toBeNull();
      act(() => {
        rafQueue.shift()!(16);
      });
      const zug = document.body.querySelector<HTMLElement>(".markier-zug");
      expect(zug).not.toBeNull();
      expect(zug!.style.width).toBe("110px");
      expect(zug!.style.height).toBe("80px");
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });
});
