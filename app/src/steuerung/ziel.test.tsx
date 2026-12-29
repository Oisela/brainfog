// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import * as einstieg from "../tutor/einstieg";
import type { SteuerZiel } from "./api";
import { gemischtQueue } from "./gemischt";
import { useZielOeffnen } from "./ziel";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  vi.restoreAllMocks();
  gemischtQueue.leere();
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
});

function Knopf({ ziel }: { ziel: SteuerZiel }) {
  const { oeffne } = useZielOeffnen();
  return <button onClick={() => void oeffne(ziel)}>los</button>;
}

async function klickeAuf(ziel: SteuerZiel) {
  const oeffneFach = vi.fn();
  const lernpfad = vi.fn();
  const geheZu = vi.fn();
  const nav: Navigation = {
    lernpfad,
    lernZiel: null,
    alleLektionen: () => {},
    oeffneFach,
    fachZiel: null,
    oeffneKnoten: vi.fn(),
    knotenZiel: null,
    geheZu,
    leistenKlick: 0,
  };
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root!.render(
      <NavigationKontext.Provider value={nav}>
        <Knopf ziel={ziel} />
      </NavigationKontext.Provider>,
    ),
  );
  await act(async () => wurzel.querySelector("button")!.click());
  return { oeffneFach, lernpfad, geheZu };
}

describe("a target on a sheet (VF-09)", () => {
  it("routes a sheet target with a part through oeffneUebungEinstieg instead of Cortex Aufgaben", async () => {
    const spy = vi.spyOn(einstieg, "oeffneUebungEinstieg").mockResolvedValue();
    const { oeffneFach, geheZu } = await klickeAuf({ art: "blatt", blatt: "B1", titel: "Blatt 1", fach: "F1", nr: "2a" });
    expect(oeffneFach).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith({ titel: "Blatt 1", fachId: "F1", pruefung: "B1", nr: "2a", geheZu });
  });

  it("routes a sheet target without a part through oeffneUebungEinstieg", async () => {
    const spy = vi.spyOn(einstieg, "oeffneUebungEinstieg").mockResolvedValue();
    const { oeffneFach, geheZu } = await klickeAuf({ art: "blatt", blatt: "B1", titel: "Blatt 1", fach: "F1", nr: null });
    expect(oeffneFach).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith({ titel: "Blatt 1", fachId: "F1", pruefung: "B1", nr: undefined, geheZu });
  });

  it("passes uebung: true only for exercise lessons (aufgabe: true)", async () => {
    const { lernpfad } = await klickeAuf({ art: "lektion", lektion: "L1", titel: "Theorie", thema: "T1", schritt: null, aufgabe: false });
    expect(lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Theorie", lektion: "L1" });
  });
});

describe("mixed task queue (#1728)", () => {
  it("keeps the full mixed queue in order, advances to the next task and clears on direct open", async () => {
    const lernpfad = vi.fn();
    const nav: Navigation = {
      lernpfad,
      lernZiel: null,
      alleLektionen: () => {},
      oeffneFach: vi.fn(),
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu: vi.fn(),
      leistenKlick: 0,
    };
    const eins: SteuerZiel = { art: "lektion", lektion: "L1", titel: "Aufgabe 1", thema: "T1", schritt: null, aufgabe: true };
    const zwei: SteuerZiel = { art: "lektion", lektion: "L2", titel: "Aufgabe 2", thema: "T2", schritt: null, aufgabe: true };
    function Steurer() {
      const { oeffne, oeffneGemischt, weiterGemischt } = useZielOeffnen();
      return (
        <>
          <button data-testid="g-start" onClick={() => void oeffneGemischt([eins, zwei])} />
          <button data-testid="g-weiter" onClick={() => void weiterGemischt()} />
          <button data-testid="g-einzel" onClick={() => void oeffne(eins)} />
        </>
      );
    }
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <NavigationKontext.Provider value={nav}>
          <Steurer />
        </NavigationKontext.Provider>,
      ),
    );

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="g-start"]')!.click());
    expect(lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Aufgabe 1", lektion: "L1", uebung: true });
    expect(gemischtQueue.zustand()).toEqual({ aktuell: eins, rest: [zwei] });

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="g-weiter"]')!.click());
    expect(lernpfad).toHaveBeenLastCalledWith({ thema: "T2", titel: "Aufgabe 2", lektion: "L2", uebung: true });
    expect(gemischtQueue.zustand()).toEqual({ aktuell: zwei, rest: [] });

    // Re-queue then call single open: direct open clears stale mixed queue.
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="g-start"]')!.click());
    expect(gemischtQueue.zustand()?.rest).toHaveLength(1);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="g-einzel"]')!.click());
    expect(gemischtQueue.zustand()).toBeNull();
  });
});
