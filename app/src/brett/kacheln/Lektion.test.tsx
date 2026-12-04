// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "../BrettFlaeche";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";

const aufrufe: { befehl: string; args: Record<string, unknown> }[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string, args: Record<string, unknown>) => {
    aufrufe.push({ befehl, args });
    if (befehl === "brett_lektion") {
      if (args.id === "01GESPERRT0000000000000000") {
        throw "Die Lektion gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.";
      }
      if (args.id === "01FEHLT0000000000000000000") {
        throw "Keine Lektion mit der ID „01FEHLT0000000000000000000“.";
      }
      return {
        id: args.id,
        titel: "Gauß'sches Gesetz",
        text: "Der Fluss durch eine geschlossene Fläche ist $\\Phi = \\frac{Q}{\\varepsilon_0}$.\n\n## Schritt 1\n\nSymmetrie nutzen.",
      };
    }
    throw new Error(befehl);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const karte = (id: string, ziel: string): BrettLiegend => ({
  art: "lektion",
  id,
  ziel,
  x: 2,
  y: 4,
  b: 48,
  h: 36,
  wer: "tutor",
});

const brett = (elemente: BrettLiegend[]): BrettStand => ({
  id: "b1",
  titel: "Probe",
  elemente,
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
});

describe("Kachel lektion", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    aufrufe.length = 0;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const zeige = (elemente: BrettLiegend[]) => act(async () => root.render(<BrettFlaeche stand={brett(elemente)} />));
  const k = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  it("calls brett_lektion with ziel and renders title and Markdown text", async () => {
    const ziel = "01M61H2CRWABBTQCJQ6750P1X2";
    await zeige([karte("l1", ziel)]);
    expect(aufrufe).toEqual([{ befehl: "brett_lektion", args: { id: ziel } }]);
    const el = k("l1");
    expect(el.textContent).toContain("Gauß'sches Gesetz");
    expect(el.textContent).toContain("Symmetrie nutzen.");
    expect(el.querySelector(".lesetext .katex")).not.toBeNull();
    expect(el.querySelector("[data-lebt='1']")).toBeNull();
    expect(el.dataset.lebt).toBeUndefined();
  });

  it("shows a placeholder with a short reason when the lesson is missing or kept back", async () => {
    await zeige([
      karte("l-fehlt", "01FEHLT0000000000000000000"),
      karte("l-sperre", "01GESPERRT0000000000000000"),
    ]);
    expect(k("l-fehlt").textContent).toContain("Lektion fehlt");
    expect(k("l-fehlt").textContent).toContain("Keine Lektion mit der ID");
    expect(k("l-sperre").textContent).toContain("Lektion zurückgehalten");
    expect(k("l-sperre").textContent).toContain("zurückgehaltenen Prüfung");
  });
});
