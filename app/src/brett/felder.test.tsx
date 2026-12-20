// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import { BrettFlaeche } from "./BrettFlaeche";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const leer: BrettStand = { id: "D2", titel: "Brett", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
const text = (id: string, schritt: number, x = 0): BrettLiegend => ({ art: "text", id, text: id, wer: "tutor", schritt, x, y: 0 });

describe("Signalling and fields on the board (0.8.55, D2)", () => {
  it("highlights the newest step, follows the step played back, and marks a field box", async () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const feld: BrettLiegend = { art: "kasten", id: "FB", titel: "Feld B: Skizze & Wirkmodell", wer: "tutor", schritt: 1, x: 0, y: 40, b: 40, h: 30 };
    const stand = { ...leer, elemente: [feld, text("A1", 1), text("A2", 2, 20)] };
    const an = (id: string) => box.querySelector<HTMLElement>(`.brett-el[data-id="${id}"]`)!.dataset.signal;
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    expect(an("A2")).toBe("aktiv");
    expect(an("A1")).toBeUndefined();
    expect(an("FB")).toBeUndefined();
    expect(box.querySelector<HTMLElement>('.brett-kasten[data-id="FB"]')!.dataset.feld).toBe("B");
    await act(async () => root.render(<BrettFlaeche stand={stand} schritt={1} />));
    expect(an("A1")).toBe("aktiv");
    // A lazy tile swaps its placeholder for the real node: the new node keeps the mark.
    const alt = box.querySelector<HTMLElement>('.brett-el[data-id="A1"]')!;
    const neu = alt.cloneNode(true) as HTMLElement;
    delete neu.dataset.signal;
    await act(async () => alt.replaceWith(neu));
    expect(an("A1")).toBe("aktiv");
    // Mutations outside `.brett-welt` or text-only nodes inside it do not scan the board.
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const scan = vi.spyOn(welt, "querySelectorAll");
    const aussen = document.createElement("div");
    await act(async () => {
      raum.appendChild(aussen);
      welt.appendChild(document.createTextNode(" "));
    });
    expect(scan).not.toHaveBeenCalled();
    aussen.remove();
    scan.mockRestore();
    await act(async () => root.unmount());
    box.remove();
  });
});
