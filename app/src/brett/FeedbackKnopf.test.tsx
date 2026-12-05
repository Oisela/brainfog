// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { fuelle, gefuellt } from "../design/steckplatz";
import { FeedbackKnopf, frei, GESAMMELT, gemerktBei } from "./FeedbackKnopf";
import { umSkizze, type Kiste } from "./geometrie";
import { KachelPlaetze } from "./karten";

const invoke = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown): Promise<unknown> => ({ id: "R", regel: "x", erklaerart: "formel_lesen" })));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const sendeAnTutor = vi.hoisted(() => vi.fn((_a: { aktion: string; text: string }) => true));
vi.mock("../tutor/anfrage", () => ({ sendeAnTutor }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  invoke.mockClear();
  sendeAnTutor.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const knopf = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;
const tippe = (wert: string) => {
  const input = host.querySelector("input") as HTMLInputElement;
  // React reads the value through the native setter.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, wert);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("Feedback an der Kachel (0.7, I1)", () => {
  it("stands at the tiles only: the tutor window has none, the round button of the head is the one (Alessio, 3. 12.)", async () => {
    await import("./feedback.platz");
    expect(gefuellt("kachel")).toBe(true);
    expect(gefuellt("hinten")).toBe(false);
    expect(gefuellt("rechts")).toBe(false);
  });

  it("draws the symbol small at a tile, like the other tile symbols (KD1)", () => {
    act(() => root.render(<FeedbackKnopf brett={() => "B"} kachel="K" />));
    expect(document.body.querySelector(".feedback-knopf-auf svg")?.getAttribute("width")).toBe("12");
  });

  it("gut or nicht gut, then Darstellung or Erklärung, a sentence if he likes; the core keeps it at the kind", async () => {
    act(() => root.render(<FeedbackKnopf brett={() => "B"} kachel="K" />));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    act(() => (host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement).click());
    const senden = () => knopf("Senden");
    expect(senden().disabled).toBe(true);
    act(() => knopf("Darstellung").click());
    // Without the judgement it is not sent.
    expect(senden().disabled).toBe(true);
    act(() => knopf("nicht gut").click());
    expect(knopf("nicht gut").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("Darstellung").getAttribute("aria-pressed")).toBe("true");
    // The sentence is optional (design: „ein Satz, wenn du willst“).
    expect(senden().disabled).toBe(false);
    act(() => tippe("Der Pfeil ist zu dick."));
    await act(async () => senden().click());
    expect(invoke).toHaveBeenCalledWith("wb_feedback_knopf", { brett: "B", kachel: "K", gut: false, betrifft: "darstellung", text: "Der Pfeil ist zu dick." });
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Gemerkt für Blöcke der Art „formel lesen“.");

    // He offers to do it better at once (design); Ja asks the tutor on the way that is already there.
    expect(host.textContent).toContain("Soll ich die Kachel gleich neu zeichnen?");
    act(() => knopf("Ja").click());
    expect(sendeAnTutor).toHaveBeenCalledWith({ aktion: "weiter", text: "Zeichne die Kachel K bitte gleich neu, nach der neuen Regel: x" });
    expect(host.textContent).not.toContain("gleich neu zeichnen");
  });

  it("offers no redraw after gut, and Später closes the offer", async () => {
    // „gut“ without a sentence is no rule, only a line in the history (18. 11.).
    invoke.mockResolvedValueOnce(null);
    act(() => root.render(<FeedbackKnopf brett={() => "B"} kachel="K" />));
    act(() => (host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement).click());
    act(() => knopf("gut").click());
    act(() => knopf("Erklärung").click());
    await act(async () => knopf("Senden").click());
    expect(invoke.mock.calls[0][1]).toEqual({ brett: "B", kachel: "K", gut: true, betrifft: "erklaerung", text: "" });
    expect(host.querySelector('[role="status"]')?.textContent).toBe(GESAMMELT);
    expect(host.textContent).not.toContain("gleich neu zeichnen");

    act(() => knopf("nicht gut").click());
    act(() => knopf("Darstellung").click());
    await act(async () => knopf("Senden").click());
    act(() => knopf("Später").click());
    expect(host.textContent).not.toContain("gleich neu zeichnen");
    expect(sendeAnTutor).not.toHaveBeenCalled();
  });

  it("lifts the button out of a tile without frame, keeps it in the title row of one with frame", () => {
    const gerahmt = new Map([["F", "Formel"]]);
    const el = (id: string, art: string) => ({ id, art }) as unknown as BrettLiegend;
    expect([el("F", "formel"), el("G", "formel"), el("Z", "zeile"), el("U", "text"), el("S", "pfad"), el("T", "tafel"), el("K", "kasten")].map((e) => frei(e, gerahmt))).toEqual([
      false,
      true,
      true,
      true,
      // A sketch has its frame (test Z1d, E5).
      false,
      false,
      false,
    ]);
  });

  it("is no higher than the title row of a tile, so it never lies on the end of its formula (test Z1d, E5)", () => {
    const stil = document.createElement("style");
    // Every button is --knopf-h high (base.css): the flag was 44 px and reached into the first line.
    stil.textContent = readFileSync("src/design/tokens.css", "utf8") + readFileSync("src/design/base.css", "utf8") + readFileSync("src/brett/feedback-knopf.css", "utf8");
    document.head.appendChild(stil);
    try {
      act(() => root.render(<FeedbackKnopf brett={() => "B"} kachel="K" />));
      expect(getComputedStyle((host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement)).minHeight).toBe("0");
    } finally {
      stil.remove();
    }
  });

  it("has one place per tile: a sketch or a box has one, at the corner of its frame, its parts none (test Z1d, E5)", () => {
    const weg = fuelle("kachel", ({ el }) => <b>{el.id}</b>);
    const tutor = { wer: "tutor" } as const;
    const elemente = [
      { art: "kasten", id: "K", x: 0, y: 0, b: 30, h: 20, titel: "Potenziale", ...tutor },
      { art: "formel", id: "K1", formel: "$\\phi$", x: 2, y: 4, ...tutor },
      { art: "text", id: "K2", text: "Arbeit", x: 2, y: 10, ...tutor },
      { art: "pfad", id: "S", d: "M0 0L100 100", x: 50, y: 0, b: 20, h: 10, ...tutor },
      { art: "text", id: "S1", text: "Gas", x: 55, y: 5, ...tutor },
      { art: "formel", id: "F", formel: "$x$", x: 0, y: 40, ...tutor },
    ] as BrettLiegend[];
    const kiste = (e: BrettLiegend): Kiste => {
      const o = e as unknown as { x: number; y: number; b?: number; h?: number };
      return { x: o.x * 10, y: o.y * 10, b: (o.b ?? 6) * 10, h: (o.h ?? 3) * 10 };
    };
    const kisten = new Map(elemente.map((e) => [e.id, kiste(e)]));
    try {
      act(() => root.render(<KachelPlaetze elemente={elemente} kisten={kisten} brett="B" />));
      const plaetze = [...host.querySelectorAll<HTMLElement>(".brett-kachel-platz")];
      expect(plaetze.map((p) => p.dataset.fuer)).toEqual(["K", "S", "F"]);
      // The sketch's place is at the top right of its frame, which holds its label.
      const rahmen = umSkizze({ x: 500, y: 0, b: 200, h: 100 });
      expect([plaetze[1].style.left, plaetze[1].style.top]).toEqual([`${rahmen.x + rahmen.b}px`, `${rahmen.y}px`]);
      // A very narrow sketch still gets enough width so the flag never overlaps "Skizze" (0.7, Z5-A).
      expect(umSkizze({ x: 0, y: 0, b: 10, h: 40 }).b).toBeGreaterThanOrEqual(104);
    } finally {
      weg();
    }
  });

  it("shows the core's refusal, and without a board points to the big button", async () => {
    invoke.mockRejectedValueOnce("Abgewiesen: `regel` widerspricht dem festen Kern");
    act(() => root.render(<FeedbackKnopf brett={() => "B"} kachel={null} />));
    act(() => (host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement).click());
    act(() => knopf("nicht gut").click());
    act(() => knopf("Erklärung").click());
    act(() => tippe("Zu schnell."));
    await act(async () => knopf("Senden").click());
    expect(invoke.mock.calls[0][1]).toEqual({ brett: "B", kachel: null, gut: false, betrifft: "erklaerung", text: "Zu schnell." });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Abgewiesen");

    act(() => root.render(<FeedbackKnopf brett={() => null} kachel={null} />));
    act(() => (host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement).click());
    act(() => (host.querySelector('button[aria-label^="Feedback"]') as HTMLButtonElement).click());
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).toContain("großen Feedback-Knopf");
    expect(gemerktBei(undefined)).toBe("Gemerkt für alle Blöcke.");
  });
});
