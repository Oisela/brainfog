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

  it("wires Feld A translation help, Feld B breaking-point marks, and Feld C cover switch", async () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const stand: BrettStand = {
      ...leer,
      id: "D2b",
      elemente: [
        { art: "kasten", id: "FA", titel: "Feld A: Gegeben & Annahmen", wer: "tutor", schritt: 1, x: 0, y: 0, b: 48, h: 30 },
        { art: "kasten", id: "FB", titel: "Feld B: Skizze & Wirkmodell", wer: "tutor", schritt: 1, x: 52, y: 0, b: 48, h: 30 },
        { art: "kasten", id: "FC", titel: "Feld C: Schritte & Gleichungen", wer: "tutor", schritt: 1, x: 0, y: 34, b: 48, h: 30 },
        { art: "text", id: "a1", text: "reibungsfrei, löst nicht ab", wer: "tutor", schritt: 1, x: 2, y: 6 },
        { art: "text", id: "b1", text: "Bruchstelle: Licht hat keine Räder", wer: "tutor", schritt: 2, x: 54, y: 6 },
        { art: "pfeil", id: "b2", text: "Bruchstelle: keine Masse", wer: "tutor", schritt: 2, von: [56, 14], nach: [76, 14] },
        { art: "text", id: "c1", text: "Muster: F = m a", wer: "tutor", schritt: 3, x: 2, y: 40 },
        { art: "text", id: "c2", text: "Eigener Versuch", wer: "ich", schritt: 3, x: 2, y: 48 },
        { art: "text", id: "out", text: "masselos", wer: "tutor", schritt: 3, x: 120, y: 80 },
      ],
      feld_analyse: {
        feld_a: "FA",
        uebersetzungen: [
          { begriff: "reibungsfrei", formel: "$\\mu = 0$" },
          { begriff: "löst nicht ab", formel: "$N \\ge 0$" },
        ],
        bruchstellen: ["b1", "b2"],
        feld_c: "FC",
        feld_c_tutor_ids: ["c1"],
        glossar: [
          { begriff: "reibungsfrei", formel: "$\\mu = 0$" },
          { begriff: "$v_{\\max}$", formel: "$dv/dt = 0$" },
          { begriff: "löst nicht ab", formel: "$N \\ge 0$" },
          { begriff: "aus der Ruhe", formel: "$v_0 = 0$" },
          { begriff: "konstante Geschwindigkeit", formel: "$\\vec{a} = 0$ (nur geradlinig)" },
        ],
      },
    };

    await act(async () => root.render(<BrettFlaeche stand={stand} />));

    // Feld A: automatic translation strip + accessible glossary toggle closed by Escape.
    const hilfeA = box.querySelector<HTMLElement>('[data-feld-hilfe="A"]')!;
    expect(hilfeA.textContent).toContain("reibungsfrei");
    expect(hilfeA.textContent).toContain("löst nicht ab");
    expect(hilfeA.textContent).not.toContain("masselos");
    const knopfA = box.querySelector<HTMLButtonElement>('.brett-kasten[data-id="FA"] button.brett-feld-knopf')!;
    expect(knopfA.getAttribute("aria-expanded")).toBe("false");
    await act(async () => knopfA.click());
    expect(knopfA.getAttribute("aria-expanded")).toBe("true");
    const glossar = box.querySelector<HTMLElement>(`#${CSS.escape(knopfA.getAttribute("aria-controls")!)}`)!;
    expect(glossar.textContent).toContain("aus der Ruhe");
    expect(glossar.querySelectorAll('[data-treffer="ja"]').length).toBe(2);
    for (const eintrag of glossar.querySelectorAll("li")) {
      expect(eintrag.children).toHaveLength(2);
      expect(eintrag.children[1].classList.contains("brett-feld-glossar-formel")).toBe(true);
      const loseTextknoten = [...eintrag.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim().length > 0);
      expect(loseTextknoten).toEqual([]);
    }
    const gemischt = [...glossar.querySelectorAll("li")].find((li) => li.textContent?.includes("konstante Geschwindigkeit"))!;
    expect(gemischt.children[1].textContent).toContain("(nur geradlinig)");
    expect(gemischt.children[1].querySelector(".katex")).not.toBeNull();
    await act(async () => {
      glossar.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(knopfA.getAttribute("aria-expanded")).toBe("false");

    // Feld B: breaking-point text and arrow marked; elements outside Feld B untouched.
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="b1"]')!.dataset.bruchstelle).toBe("ja");
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="b2"]')!.dataset.bruchstelle).toBe("ja");
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="a1"]')!.dataset.bruchstelle).toBeUndefined();
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="out"]')!.dataset.bruchstelle).toBeUndefined();

    // Feld C: Benjamin-Franklin cover switch hides tutor derivation only, keeps learner notes visible.
    const schalter = box.querySelector<HTMLButtonElement>('.brett-kasten[data-id="FC"] [role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    const c1 = () => box.querySelector<HTMLElement>('.brett-el[data-id="c1"]')!;
    const c2 = () => box.querySelector<HTMLElement>('.brett-el[data-id="c2"]')!;
    expect(c1().dataset.verdeckt).toBeUndefined();
    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(c1().dataset.verdeckt).toBe("ja");
    expect(c1().getAttribute("aria-hidden")).toBe("true");
    expect(c1().hasAttribute("inert")).toBe(true);
    expect(c2().dataset.verdeckt).toBeUndefined();
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="out"]')!.dataset.verdeckt).toBeUndefined();
    expect(box.querySelector('[data-id="FC"] [role="status"]')?.textContent).toContain("rekonstruieren");
    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(c1().dataset.verdeckt).toBeUndefined();
    expect(c1().getAttribute("aria-hidden")).toBeNull();
    expect(c1().hasAttribute("inert")).toBe(false);
    expect(box.querySelector('[data-id="FC"] [role="status"]')).toBeNull();

    // Switching to another board resets cover and glossary state.
    await act(async () => schalter.click());
    await act(async () => root.render(<BrettFlaeche stand={{ ...stand, id: "D2b-2" }} />));
    expect(box.querySelector<HTMLButtonElement>('.brett-kasten[data-id="FC"] [role="switch"]')!.getAttribute("aria-checked")).toBe("false");

    await act(async () => root.unmount());
    box.remove();
  });

  it("sets data-signal on the two newest tutor content elements when a 4-field board has no step or gaze", async () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const stand: BrettStand = {
      ...leer,
      id: "AT2561",
      elemente: [
        { art: "kasten", id: "FA", titel: "Feld A: Gegeben & Annahmen", wer: "tutor", x: 0, y: 0, b: 48, h: 30 },
        { art: "kasten", id: "FB", titel: "Feld B: Skizze & Wirkmodell", wer: "tutor", x: 52, y: 0, b: 48, h: 30 },
        { art: "kasten", id: "FC", titel: "Feld C: Schritte & Gleichungen", wer: "tutor", x: 0, y: 34, b: 48, h: 30 },
        { art: "kasten", id: "FD", titel: "Feld D: Grenzfall & Fazit", wer: "tutor", x: 52, y: 34, b: 48, h: 30 },
        { art: "text", id: "t1", text: "Start", wer: "tutor", x: 2, y: 6 },
        { art: "text", id: "t2", text: "Ansatz", wer: "tutor", x: 2, y: 12 },
        { art: "text", id: "t3", text: "Fazit", wer: "tutor", x: 54, y: 40 },
        { art: "text", id: "m1", text: "Eigene Notiz", wer: "ich", x: 54, y: 46 },
      ],
    };
    const an = (id: string) => box.querySelector<HTMLElement>(`.brett-el[data-id="${id}"]`)!.dataset.signal;
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    for (const id of ["FA", "FB", "FC", "FD", "t1", "m1"]) expect(an(id), id).toBeUndefined();
    expect(an("t2")).toBe("aktiv");
    expect(an("t3")).toBe("aktiv");
    await act(async () => root.unmount());
    box.remove();
  });
});
