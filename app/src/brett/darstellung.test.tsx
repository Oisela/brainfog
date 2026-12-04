// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BrettAbspielen } from "./BrettAbspielen";
import type { BrettStand } from "../../../typen/BrettStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// TESTWEG-3: the board from the check of 12. 11. in clean units, in its log order (the box laid
// after the text and formula it frames, as a tutor does).
const STAND: BrettStand = {
  id: "b1",
  titel: "Federpendel",
  elemente: [
    { art: "text", id: "t1", text: "Federpendel: Hookesches Gesetz", x: 4, y: 5, wer: "tutor", schritt: 1 },
    { art: "formel", id: "f1", formel: "$F = -k\\,x$", x: 4, y: 10, wer: "tutor", schritt: 1 },
    { art: "kasten", id: "k1", titel: "Schritt 1", x: 2, y: 2, b: 44, h: 16, wer: "tutor", schritt: 1 },
    {
      art: "frage",
      id: "q1",
      text: "Was passiert mit $F$, wenn man $x$ verdoppelt?",
      optionen: [{ text: "$F$ verdoppelt sich" }, { text: "$F$ bleibt gleich" }],
      richtig: [0],
      x: 50,
      y: 2,
      b: 40,
      h: 22,
      wer: "tutor",
    },
    {
      art: "ausschnitt",
      id: "a1",
      quelle: "blatt-optik.pdf",
      seite: 1,
      bereich: { x: 0.05, y: 0.08, b: 0.8, h: 0.25 },
      text: "Aufgabe 1a",
      x: 2,
      y: 26,
      b: 60,
      h: 20,
      wer: "tutor",
    },
    // The tutor's arrow across the cut-out: its box is 560 × 40 px.
    { art: "pfeil", id: "p1", von: [2, 30], nach: [58, 34], wer: "tutor" },
  ],
  fremde: [],
  verbindungen: [],
  schritte: [{ nr: 1, satz: "Die Federkraft ist proportional zur Auslenkung." }],
  gemeldet: [],
} as BrettStand;

describe("Darstellung auf dem Brett", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    // From the app folder: under happy-dom `?raw` gives CSS empty (as in Shell.test.tsx).
    const stil = document.createElement("style");
    stil.textContent = ":root { --sheet: #fff; }" + readFileSync("src/brett/brett.css", "utf8") + readFileSync("src/brett/karten-k2.css", "utf8");
    document.head.appendChild(stil);
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await act(async () => root.render(<BrettAbspielen stand={STAND} />));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
    document.head.innerHTML = "";
  });
  const el = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  it("lets text and formula show through a box laid after them", () => {
    const kasten = getComputedStyle(el("k1"));
    expect(["", "transparent", "rgba(0, 0, 0, 0)"]).toContain(kasten.backgroundColor);
    // Pressing on the text under the box reaches the text, the box's title still moves the box.
    expect(kasten.pointerEvents).toBe("none");
    expect(getComputedStyle(el("k1").querySelector(".brett-kasten-titel")!).pointerEvents).toBe("auto");
  });

  it("lets the pointer through an arrow's box to the tile under it, only what is drawn takes it (test finding 5)", () => {
    expect(getComputedStyle(el("p1")).pointerEvents).toBe("none");
    expect(getComputedStyle(el("p1").querySelector("line")!).pointerEvents).toBe("auto");
  });

  it("frames the board above the step bar, not behind it (TESTWEG-4)", async () => {
    // happy-dom has no layout: the board is 800 × 600 and the bar's top 80 px above its bottom.
    const vorher = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const oben = this.classList.contains("brett-unten") ? 520 : 0;
      return { x: 0, y: oben, left: 0, top: oben, right: 800, bottom: 600, width: 800, height: 600 - oben, toJSON() {} } as DOMRect;
    };
    try {
      await act(async () => root.render(<BrettAbspielen stand={{ ...STAND, id: "b2" }} />));
    } finally {
      HTMLElement.prototype.getBoundingClientRect = vorher;
    }
    // Without sizes every box is a point at 0, so the camera puts it in the middle of the free height.
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    expect(welt.style.transform).toMatch(/^translate\(400px, 260px\)/);
  });

  it("keeps the step bar and the view controls in one row, the sentence giving way (TESTWEG-4)", () => {
    const unten = box.querySelector<HTMLElement>(".brett-unten")!;
    expect(unten.querySelector(".brett-schritte")).not.toBeNull();
    expect(unten.querySelector(".brett-steuerung")).not.toBeNull();
    expect(getComputedStyle(unten).display).toBe("flex");
    expect(getComputedStyle(unten.querySelector(".brett-steuerung")!).flexShrink).toBe("0");
    expect(getComputedStyle(unten.querySelector(".brett-schritte")!).minWidth).toBe("0");
  });

  it('puts "Frage dazu" beside the element, not on its last letter (TESTWEG-4), and not half out of its corner (test Z1)', () => {
    const knopf = box.querySelector<HTMLElement>(".brett-nachfrage")!;
    // Its left edge is the element's right edge, its top the element's top: nothing moves it up.
    expect(["", "none"]).toContain(getComputedStyle(knopf).transform);
  });

  it("leaves text and formula inside a box without a frame of their own: they belong to it (test Z1)", () => {
    expect(el("t1").classList).not.toContain("brett-gerahmt");
    expect(el("f1").classList).not.toContain("brett-gerahmt");
  });

  it('hides "Frage dazu" until its element is pointed at (UI-KLEIN V1)', () => {
    const knopf = box.querySelector<HTMLElement>(".brett-nachfrage")!;
    expect(getComputedStyle(knopf).opacity).toBe("0");
    knopf.classList.add("zeigt");
    expect(getComputedStyle(knopf).opacity).toBe("1");
  });

  it("draws the question card at its place, not faded, with its formulas", () => {
    const frage = el("q1");
    // The "Frage dazu" buttons once shared the card's class and gave it their look.
    expect(box.querySelectorAll(".brett-frage")).toHaveLength(1);
    expect(box.querySelectorAll(".brett-nachfrage")).toHaveLength(STAND.elemente.length);
    const stil = getComputedStyle(frage);
    expect(["", "none"]).toContain(stil.transform);
    expect(["", "1"]).toContain(stil.opacity);
    const formeln = [...frage.querySelectorAll<HTMLElement>(".brett-frage-optionen .katex")];
    expect(formeln).toHaveLength(2);
    for (const f of formeln) expect(getComputedStyle(f).display).not.toBe("none");
  });
});
