// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bereicheAus, Kapitelwahl, type KapitelWahl } from "./Kapitelwahl";
import type { LektionGliederung } from "../../../typen/LektionGliederung";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const G: LektionGliederung = {
  seiten: 6,
  kapitel: [
    { titel: "Kapitel 1", ebene: 1, von: 1, bis: 3 },
    { titel: "1.1 Ladung", ebene: 2, von: 2, bis: 3 },
    { titel: "Kapitel 2", ebene: 1, von: 4, bis: 5 },
    { titel: "Kapitel 3", ebene: 1, von: 6, bis: 6 },
  ],
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("a ticked chapter covers its sections, typed pages come after", () => {
  const k = G.kapitel;
  expect(bereicheAus(k, new Set(), "", "", 6)).toEqual([]);
  expect(bereicheAus(k, new Set([0, 1, 2]), "", "", 6)).toEqual([
    { von: 1, bis: 3 },
    { von: 4, bis: 5 },
  ]);
  expect(bereicheAus(k, new Set([1]), "6", "", 6)).toEqual([
    { von: 2, bis: 3 },
    { von: 6, bis: 6 },
  ]);
  // Beyond the PDF or half typed: nothing yet.
  expect(bereicheAus([], new Set(), "5", "9", 6)).toEqual([]);
  expect(bereicheAus([], new Set(), "", "4", 6)).toEqual([]);
  expect(bereicheAus([], new Set(), "5", "2", 6)).toEqual([{ von: 2, bis: 5 }]);
});

it("ticking chapters shows what the window holds and reports the ranges", async () => {
  let wahl: KapitelWahl | undefined;
  const zeige = async () =>
    act(async () =>
      root.render(
        <Kapitelwahl datei="D" wahl={wahl} onWahl={(w) => (wahl = w)} laden={async () => G} />,
      ),
    );
  await zeige();
  const boxen = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxen().map((b) => b.parentElement!.textContent)).toEqual([
    "Kapitel 1S. 1–3",
    "1.1 LadungS. 2–3",
    "Kapitel 2S. 4–5",
    "Kapitel 3S. 6",
  ]);
  act(() => boxen()[0].click());
  expect(wahl!.bereiche).toEqual([{ von: 1, bis: 3 }]);
  await zeige();
  // The section inside is shown ticked and cannot be unticked alone.
  expect(boxen()[1].checked && boxen()[1].disabled).toBe(true);
  act(() => boxen()[3].click());
  expect(wahl!.bereiche).toEqual([
    { von: 1, bis: 3 },
    { von: 6, bis: 6 },
  ]);
  // Mounted anew with the same choice (Weiter, Zurück): it shows ticked again.
  act(() => root.unmount());
  root = createRoot(host);
  await zeige();
  expect(boxen().map((b) => b.checked)).toEqual([true, true, false, true]);
});

it("without bookmarks only the pages", async () => {
  await act(async () =>
    root.render(
      <Kapitelwahl datei="D" onWahl={() => {}} laden={async () => ({ seiten: 3, kapitel: [] })} />,
    ),
  );
  expect(host.querySelectorAll('input[type="checkbox"]').length).toBe(0);
  expect(host.textContent).toContain("Nur diese Seiten");
  expect(host.textContent).toContain("von 3");
});
