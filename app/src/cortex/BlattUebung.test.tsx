// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  geheZu: vi.fn(),
  vorbereiten: vi.fn(),
  go: vi.fn(),
  brettStand: { current: null as unknown },
}));

vi.mock("../layout/navigation", () => ({
  useNavigation: () => ({ geheZu: mocks.geheZu }),
}));

vi.mock("../brett/uebung", () => ({
  uebungApi: {
    vorbereiten: mocks.vorbereiten,
    go: mocks.go,
  },
}));

vi.mock("../brett/seite", () => ({
  tutorBrett: {
    abonniere: () => () => {},
    zustand: () => mocks.brettStand.current,
    setze: (v: unknown) => {
      mocks.brettStand.current = v;
    },
  },
}));

import { BlattUebung } from "./BlattUebung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("BlattUebung", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.geheZu.mockReset();
    mocks.vorbereiten.mockReset();
    mocks.go.mockReset();
    mocks.brettStand.current = null;
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  const knopf = (text: string) =>
    [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

  it("prepares the filtered subtask plan on 'Los' and navigates to tutor on 'Go' when board opens", async () => {
    mocks.vorbereiten.mockResolvedValue({
      plan: {
        titel: "Blatt 2",
        schritte: [
          { titel: "Aufgabe 1", teile: ["a) Erstes"] },
          { titel: "Aufgabe 2", teile: ["a) Alt", "b) Ziel", "c) Weiter"] },
        ],
      },
      quellen: [],
    });
    mocks.go.mockImplementation(async () => {
      mocks.brettStand.current = { id: "wb-neu" };
    });

    await act(async () => {
      root.render(
        <BlattUebung datei="qm/Blatt2.pdf" titel="Blatt 2" nr="2b" aufgabe={2} buchstabe="b" pruefung="B-2" onZu={vi.fn()} />,
      );
    });

    expect(document.body.textContent).toContain("Blatt 2 · Aufgabe 2b");
    await act(async () => knopf("Los").click());

    expect(mocks.vorbereiten).toHaveBeenCalledWith(
      { cortex: null, blatt: "qm/Blatt2.pdf", aufgaben: [2], theorie_zuerst: false, selbst: true, pruefung: "B-2" },
      expect.anything(),
      expect.anything(),
    );
    expect(document.body.querySelector('[role="status"]')?.textContent).toBe("Bereit.");

    await act(async () => knopf("Go").click());
    expect(mocks.go).toHaveBeenCalledWith(
      expect.objectContaining({ blatt: "qm/Blatt2.pdf", aufgaben: [2] }),
      {
        titel: "Blatt 2",
        schritte: [{ titel: "Aufgabe 2", teile: ["b) Ziel", "c) Weiter"] }],
      },
      undefined,
      expect.any(String),
    );
    expect(mocks.geheZu).toHaveBeenCalledWith("tutor");
  });

  it("shows an error alert when the prepared plan is missing the requested subtask", async () => {
    mocks.vorbereiten.mockResolvedValue({
      plan: { titel: "Blatt 2", schritte: [{ titel: "Aufgabe 2", teile: ["a) Nur a"] }] },
      quellen: [],
    });

    await act(async () => {
      root.render(
        <BlattUebung datei="qm/Blatt2.pdf" titel="Blatt 2" nr="2c" aufgabe={2} buchstabe="c" onZu={vi.fn()} />,
      );
    });

    await act(async () => knopf("Los").click());
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("Teilaufgabe 2c");
    expect(mocks.geheZu).not.toHaveBeenCalled();
  });
});
