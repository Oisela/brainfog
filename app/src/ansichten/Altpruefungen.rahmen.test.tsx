// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { Altpruefungen, type ProbeZiel } from "./Altpruefungen";

const teil = { nr: "1", punkte: 5, typ: null, familie: null, hauptknoten: null, themen: [] };
const pruefung = (id: string, extra: Partial<api.PruefungKurz> = {}): api.PruefungKurz => ({
  id, titel: `Prüfung ${id}`, datum: "2025-03-01", art: "pruefung", dauer_min: 90, max: 5, unberuehrt: false, teilaufgaben: [teil], ...extra,
});

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  altpruefungen: vi.fn(async () => ({
    pruefungen: [pruefung("P1"), pruefung("P2", { unberuehrt: true, teilaufgaben: null })],
    heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
    vorschlag: null,
    kaputt: [],
    angaben: null,
  })),
  probeListe: vi.fn(async () => []),
  pruefbereich: vi.fn(async () => Promise.reject("none")),
}));
vi.mock("../cortex/fachApi", async (original) => ({
  ...(await original<typeof import("../cortex/fachApi")>()),
  aufsparenOffen: vi.fn(async () => []),
}));
vi.mock("./KiProbeErzeugen", () => ({ KiProbeErzeugen: () => null }));
vi.mock("./MiniTests", () => ({ MiniTests: () => null }));

describe("Altpruefungen: setting a frame without a mock exam (FX3b)", () => {
  it("opens the frame view for an exam, and offers it not for an exam kept back", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const ziele: ProbeZiel[] = [];
    await act(async () => createRoot(w).render(<Altpruefungen fachId="F" onProbe={(z) => ziele.push(z)} version={0} />));
    const knoepfe = [...w.querySelectorAll("button")].filter((b) => b.textContent === "Rahmen setzen");
    expect(knoepfe).toHaveLength(1);
    await act(async () => knoepfe[0].click());
    expect(ziele).toHaveLength(1);
    expect(ziele[0]).toMatchObject({ art: "rahmen", pruefung: { id: "P1" } });
  });

  it("scrolls directly to the evaluation section once when opened via Auswerten (#1699)", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.mocked(api.altpruefungen).mockResolvedValueOnce({
      pruefungen: [pruefung("P1")],
      heatmap: {
        familien: [{ familie: "Spin", punkte: 10, anteil: 1, teilaufgaben: 1, antritte: 1, zuletzt: null }],
        kapitel: [],
        ohne_familie_punkte: 0,
        ohne_familie_teilaufgaben: 0,
      },
      vorschlag: null,
      kaputt: [],
      angaben: null,
    });
    const scrollIntoView = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const nav = {
      lernpfad: () => {},
      lernZiel: null,
      alleLektionen: () => {},
      oeffneFach: () => {},
      fachZiel: { fach: "F", reiter: "probe", bereich: "auswertung" },
      oeffneKnoten: () => {},
      knotenZiel: null,
      geheZu: () => {},
      leistenKlick: 0,
    } satisfies Navigation;
    try {
      const root = createRoot(w);
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={nav}>
            <Altpruefungen fachId="F" onProbe={() => {}} version={0} />
          </NavigationKontext.Provider>,
        ),
      );
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.instances[0]).toBe(w.querySelector('[data-testid="pruefung-auswertung"]'));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });

      // Re-rendering with the same consumed target object does not jump again.
      scrollIntoView.mockClear();
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={nav}>
            <Altpruefungen fachId="F" onProbe={() => {}} version={1} />
          </NavigationKontext.Provider>,
        ),
      );
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() => root.unmount());
    } finally {
      Element.prototype.scrollIntoView = origScroll;
      w.remove();
    }
  });

  it("marks and scrolls to the targeted past exam when opened via blattZiel (#1754)", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const scrollIntoView = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const root = createRoot(w);
    try {
      await act(async () => root.render(<Altpruefungen fachId="F" onProbe={() => {}} version={0} blattZiel="P2" zielTick={1} />));
      const ziel = w.querySelector<HTMLElement>('[data-pruefung="P2"]')!;
      expect(ziel).not.toBeNull();
      expect(ziel.dataset.markiert).toBe("1");
      expect(ziel.classList.contains("teil-markiert")).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
      expect(scrollIntoView.mock.instances[0]).toBe(ziel);
    } finally {
      act(() => root.unmount());
      Element.prototype.scrollIntoView = origScroll;
      w.remove();
    }
  });
});
