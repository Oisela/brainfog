// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SchreibblattFenster } from "./SchreibblattFenster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const knopf = (name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name,
  )!;

function strich(flaeche: HTMLCanvasElement) {
  const ev = (typ: string, x: number) =>
    flaeche.dispatchEvent(new PointerEvent(typ, { bubbles: true, clientX: x, clientY: x, pointerId: 1 }));
  ev("pointerdown", 10);
  ev("pointermove", 20);
  ev("pointerup", 30);
}

describe("SchreibblattFenster", () => {
  it("draws, hands each stroke over as a frame, undoes and starts a new page", async () => {
    const frame = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
    const flaeche = el.querySelector("canvas")!;
    expect(knopf("Rückgängig").disabled).toBe(true);

    await act(async () => strich(flaeche));
    expect(frame).toHaveBeenCalledTimes(1);
    expect(typeof frame.mock.calls[0][0]).toBe("string");
    expect(knopf("Rückgängig").disabled).toBe(false);

    await act(async () => knopf("Rückgängig").click());
    expect(knopf("Rückgängig").disabled).toBe(true);
    expect(frame).toHaveBeenCalledTimes(2);

    await act(async () => strich(flaeche));
    await act(async () => knopf("Neue Seite").click());
    expect(knopf("Rückgängig").disabled).toBe(true);
  });

  it("offers paper, four colours, eraser and export", async () => {
    const exportieren = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={() => {}} onExport={exportieren} />));
    for (const name of ["Blanko", "Karo", "Liniert"]) expect(knopf(name)).toBeTruthy();
    await act(async () => knopf("Karo").click());
    expect(knopf("Karo").getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelector(".schreibblatt-papier")?.getAttribute("data-papier")).toBe("karo");
    expect(el.querySelectorAll(".schreibblatt-farben button")).toHaveLength(4);
    await act(async () => knopf("Radierer").click());
    expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf("Stift").click());
    expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("false");
    await act(async () => knopf("Als Bild speichern").click());
    expect(exportieren).toHaveBeenCalledWith(expect.any(String));
  });
});
