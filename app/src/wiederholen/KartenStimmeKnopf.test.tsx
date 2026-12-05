// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zustand = vi.hoisted(() => ({
  z: { an: false, phase: "aus", frage: null, teil: null, hinweis: null, fehler: null, gemacht: 0 } as Record<string, unknown>,
  hoerer: new Set<() => void>(),
  schalte: vi.fn(),
}));
vi.mock("./kartenStimme", () => ({
  kartenStimme: {
    zustand: () => zustand.z,
    abonniere: (f: () => void) => {
      zustand.hoerer.add(f);
      return () => zustand.hoerer.delete(f);
    },
    schalte: zustand.schalte,
    vergissFehler: () => {},
  },
}));

import { KartenStimmeKnopf, KartenStimmeSymbol } from "./KartenStimmeKnopf";

const setze = (z: Record<string, unknown>) =>
  act(() => {
    zustand.z = { ...zustand.z, ...z };
    zustand.hoerer.forEach((f) => f());
  });

let wurzel: Root | null = null;
let ort: HTMLElement | null = null;
function zeige(el: React.ReactElement) {
  ort = document.createElement("div");
  document.body.appendChild(ort);
  wurzel = createRoot(ort);
  act(() => wurzel!.render(el));
}
const knopf = (name: string | RegExp) =>
  [...document.querySelectorAll("button")].find((b) =>
    typeof name === "string" ? b.getAttribute("aria-label") === name || b.textContent === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
  ) as HTMLButtonElement;
const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";

afterEach(() => {
  act(() => wurzel?.unmount());
  ort?.remove();
  zustand.z = { an: false, phase: "aus", frage: null, teil: null, hinweis: null, fehler: null, gemacht: 0 };
  zustand.schalte.mockClear();
});

describe("the button of the round by voice", () => {
  it("starts the round on the page and says where it is", () => {
    zeige(<KartenStimmeKnopf />);
    act(() => knopf("Karten mit Stimme").click());
    expect(zustand.schalte).toHaveBeenCalledTimes(1);
    setze({ an: true, phase: "hoert", gemacht: 2 });
    expect(knopf("Karten mit Stimme beenden").getAttribute("aria-pressed")).toBe("true");
    expect(text("kartenstimme-phase")).toContain("2 bewertet");
  });

  it("shows the effect of a finished round", () => {
    zeige(<KartenStimmeKnopf />);
    setze({ hinweis: "3 Karten gemacht, sie halten jetzt 21 Tage." });
    expect(text("kartenstimme-hinweis")).toContain("21 Tage");
  });

  it("is a symbol with a name in the tutor's bar", () => {
    zeige(<KartenStimmeSymbol />);
    act(() => knopf(/Karten mit Stimme/).click());
    expect(zustand.schalte).toHaveBeenCalledTimes(1);
  });
});
