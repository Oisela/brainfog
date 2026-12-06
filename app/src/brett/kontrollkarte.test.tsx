// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettStand } from "../../../typen/BrettStand";
import { FrageKarte } from "./FrageKarte";
import { BrettKontext } from "./karten";
import { useKartenPlatz } from "./kontrollkarte";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND = { id: "B1", titel: "Wellen", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
const KARTE = {
  id: "K1",
  art: "frage" as const,
  frage: "F1",
  text: "Was läuft?",
  optionen: [{ text: "die Phase" }, { text: "das Paket" }],
  richtig: [0],
  x: 0,
  y: 0,
  b: 36,
  h: 20,
};
const FRAGE = { art: "wb_frage", brett: "B1", frage: "F1", form: "kontrollfrage", text: "Was läuft?", optionen: KARTE.optionen, kachel: "H" };

let box: HTMLDivElement;
let wurzel: Root;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  wurzel = createRoot(box);
});
afterEach(() => {
  act(() => wurzel.unmount());
  box.remove();
});

function Platz() {
  return <span data-testid="platz">{useKartenPlatz("F1") ? "da" : "weg"}</span>;
}

async function zeige(verlauf: Record<string, unknown>[]) {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "wb_verlauf" ? verlauf : undefined));
  await act(async () => {
    wurzel.render(
      <BrettKontext.Provider value={STAND}>
        <FrageKarte el={KARTE} style={{}} />
        <Platz />
      </BrettKontext.Provider>,
    );
  });
}

describe("Kontrollkarte (KW4, point 6)", () => {
  it("gives the tutor bar its inside while the question is open", async () => {
    await zeige([FRAGE]);
    expect(box.querySelector('[data-testid="platz"]')?.textContent).toBe("da");
    expect(box.querySelector(".brett-kontrolle")?.getAttribute("data-offen")).toBe("true");
  });

  it("stays with its result once answered: the wrong try struck out, the right one marked", async () => {
    await zeige([
      FRAGE,
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 1, richtig: false },
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true },
    ]);
    expect(box.querySelector('[data-testid="platz"]')?.textContent).toBe("weg");
    const li = [...box.querySelectorAll(".brett-kontrolle li")];
    expect(li.map((l) => l.className)).toEqual(["richtig", "falsch"]);
  });
});
