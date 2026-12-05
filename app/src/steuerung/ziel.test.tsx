// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { SteuerZiel } from "./api";
import { useZielOeffnen } from "./ziel";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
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
  const nav: Navigation = {
    lernpfad: vi.fn(),
    lernZiel: null,
    alleLektionen: () => {},
    oeffneFach,
    fachZiel: null,
    oeffneKnoten: vi.fn(),
    knotenZiel: null,
    geheZu: vi.fn(),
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
  return oeffneFach;
}

describe("a target on a sheet", () => {
  it("opens the sheet at its part when the target names one", async () => {
    const fach = await klickeAuf({ art: "blatt", blatt: "B1", titel: "Blatt 1", fach: "F1", nr: "2a" });
    expect(fach).toHaveBeenCalledWith({ fach: "F1", reiter: "aufgaben", blatt: "B1", nr: "2a" });
  });

  it("opens just the sheet without a part", async () => {
    const fach = await klickeAuf({ art: "blatt", blatt: "B1", titel: "Blatt 1", fach: "F1", nr: null });
    expect(fach).toHaveBeenCalledWith({ fach: "F1", reiter: "aufgaben", blatt: "B1" });
  });
});
