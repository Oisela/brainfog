// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import { BrettKontext, Karte } from "../karten";

const invoke = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown): Promise<unknown> => ({})));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const zeigeBlockQuelle = vi.hoisted(() => vi.fn(async (_q: unknown) => {}));
vi.mock("../pdf-leiste", async (orig) => ({ ...(await orig<typeof import("../pdf-leiste")>()), zeigeBlockQuelle }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  invoke.mockClear();
  zeigeBlockQuelle.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const SKRIPT = { pdf: "Skript.pdf", seite: 41, abschnitt: "Formel 3.4" };
const stand = (el: BrettLiegend) => ({ id: "B", titel: "Optik", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }) as BrettStand;
const zeige = (el: BrettLiegend) =>
  act(() =>
    root.render(
      <BrettKontext.Provider value={stand(el)}>
        <Karte el={el} />
      </BrettKontext.Provider>,
    ),
  );
const punkte = () => [...host.querySelectorAll<HTMLButtonElement>(".brett-herkunft-punkt")];
const punkt = () => punkte()[0];
const marken = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
const gewaehlt = () => marken().filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.textContent);
const taste = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

describe("Herkunft als kleiner Punkt (0.8.9, R4)", () => {
  it("shows only a small named dot at the line, no mark buttons, on a tile in the formula color", async () => {
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$\\frac1f = \\frac1g + \\frac1b$", herkunft: SKRIPT, marke: "auswendig" } as BrettLiegend);
    expect(host.querySelector(".brett-formel")?.classList.contains("brett-mit-herkunft")).toBe(true);
    expect(punkte()).toHaveLength(1);
    expect(punkt().getAttribute("aria-label")).toBe("Herkunft: Skriptum S. 41, Formel 3.4. Marke: auswendig");
    expect(punkt().getAttribute("aria-haspopup")).toBe("menu");
    expect(punkt().getAttribute("aria-expanded")).toBe("false");
    // Nothing of "auswendig / Formelblatt / hergeleitet" stands on the board while he learns.
    expect(host.querySelector(".brett-herkunft")?.textContent).toBe("");
    expect(marken()).toHaveLength(0);
  });

  it("jumps to the place in the script on a click and opens the small menu with the mark", async () => {
    await zeige({ id: "Z1", art: "zeile", x: 0, y: 0, rechnung: "R", formel: "$a$", herkunft: SKRIPT, marke: "formelblatt" } as BrettLiegend);
    await act(async () => punkt().click());
    expect(zeigeBlockQuelle).toHaveBeenCalledWith(SKRIPT, true);
    expect(punkt().getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector('[role="menu"]')?.textContent).toContain("Skriptum S. 41, Formel 3.4");
    expect(marken().map((b) => b.textContent)).toEqual(["auswendig", "Formelblatt", "hergeleitet"]);
    expect(gewaehlt()).toEqual(["Formelblatt"]);
    // The focus goes into the menu, on the mark that is set.
    expect(document.activeElement).toBe(marken()[1]);
  });

  it("changes the mark in the menu, through the core's command, and closes it", async () => {
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$", herkunft: SKRIPT, marke: "auswendig" } as BrettLiegend);
    await act(async () => punkt().click());
    await act(async () => marken()[1].click());
    expect(invoke).toHaveBeenCalledWith("brett_marke", { id: "B", kachel: "F1", zeile: undefined, marke: "formelblatt" });
    expect(marken()).toHaveLength(0);
    expect(document.activeElement).toBe(punkt());
    expect(punkt().getAttribute("aria-label")).toContain("Marke: Formelblatt");
  });

  it("shows the board's mark once it comes, even when it is the one from before the click", async () => {
    const formel = (marke: string) => ({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$", herkunft: SKRIPT, marke }) as BrettLiegend;
    await zeige(formel("auswendig"));
    await act(async () => punkt().click());
    await act(async () => marken()[1].click());
    await zeige(formel("formelblatt"));
    // The tutor sets it back through MCP: the app follows the log, not the old click.
    await zeige(formel("auswendig"));
    expect(punkt().getAttribute("aria-label")).toContain("Marke: auswendig");
    await act(async () => punkt().click());
    expect(gewaehlt()).toEqual(["auswendig"]);
    await act(async () => marken()[1].click());
    expect(invoke).toHaveBeenLastCalledWith("brett_marke", { id: "B", kachel: "F1", zeile: undefined, marke: "formelblatt" });
  });

  it("keeps the mark when the core refuses, and says why", async () => {
    invoke.mockRejectedValueOnce("gesperrt");
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$", herkunft: SKRIPT, marke: "auswendig" } as BrettLiegend);
    await act(async () => punkt().click());
    await act(async () => marken()[2].click());
    expect(punkt().getAttribute("aria-label")).toContain("Marke: auswendig");
    expect(host.querySelector('.brett-herkunft [role="alert"]')?.textContent).toContain("gesperrt");
  });

  it("walks the menu with the arrow keys and closes it with Esc, back on the dot", async () => {
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$", herkunft: SKRIPT, marke: "hergeleitet" } as BrettLiegend);
    await act(async () => punkt().click());
    expect(document.activeElement).toBe(marken()[2]);
    await taste("ArrowDown");
    expect(document.activeElement).toBe(marken()[0]);
    await taste("ArrowUp");
    expect(document.activeElement).toBe(marken()[2]);
    await taste("Escape");
    expect(marken()).toHaveLength(0);
    expect(document.activeElement).toBe(punkt());
    expect(invoke).not.toHaveBeenCalled();
  });

  it("gives every line of a calculation its own dot, a derived one only says so", async () => {
    await zeige({
      id: "R1",
      art: "rechnung",
      x: 0,
      y: 0,
      zeilen: [
        { links: "$a$", rechts: "$b$", herkunft: SKRIPT, marke: "auswendig" },
        { links: "$c$", rechts: "$d$", herkunft: "hergeleitet", marke: "hergeleitet" },
      ],
    } as BrettLiegend);
    expect(punkte()).toHaveLength(2);
    expect(punkte()[1].getAttribute("aria-label")).toBe("Herkunft: hier hergeleitet. Marke: hergeleitet");
    await act(async () => punkte()[1].click());
    // Nothing to open for a derived line: the menu says so.
    expect(zeigeBlockQuelle).not.toHaveBeenCalled();
    expect(host.querySelector('[role="menu"]')?.textContent).toContain("hier hergeleitet");
    await act(async () => marken()[0].click());
    expect(invoke).toHaveBeenCalledWith("brett_marke", { id: "B", kachel: "R1", zeile: 1, marke: "auswendig" });
  });

  it("leaves a formula written before 0.8 as it was", async () => {
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$" } as BrettLiegend);
    expect(host.querySelector(".brett-herkunft")).toBeNull();
    expect(host.querySelector(".brett-mit-herkunft")).toBeNull();
  });

  it("disables mark menu items while brett_marke is in flight (#2623)", async () => {
    let fertig!: () => void;
    invoke.mockImplementationOnce(() => new Promise((r) => (fertig = () => r({}))));
    await zeige({ id: "F1", art: "formel", x: 0, y: 0, formel: "$a$", herkunft: SKRIPT, marke: "auswendig" } as BrettLiegend);
    await act(async () => punkt().click());
    await act(async () => marken()[1].click());
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => punkt().click());
    expect(marken().every((b) => b.disabled)).toBe(true);
    await act(async () => marken()[2].click());
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => fertig());
    expect(marken().every((b) => !b.disabled)).toBe(true);
  });
});
