// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest, leseNurStift, meldeStiftErkannt, pressureWidth } from "./eingabe";
import { SEITE_BREITE, SEITE_HOEHE } from "./leinwand";
import { erstelleSchreibblatt, ladeSchreibblatt, speichereSchreibblatt } from "./seiten";
import { leereStiftWerkzeugFuerTest, setzeStiftWerkzeug } from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SW10 unit: pressure width", () => {
  it("grows monotonically with pen pressure and stays within 0.5x to 2x", () => {
    const breiten = [0.001, 0.1, 0.3, 0.5, 0.7, 0.9, 1].map((p) => pressureWidth(p, "pen", 2));
    for (let i = 1; i < breiten.length; i++) expect(breiten[i]).toBeGreaterThan(breiten[i - 1]);
    expect(breiten[0]).toBeGreaterThanOrEqual(1);
    expect(breiten.at(-1)).toBe(4);
    expect(pressureWidth(7, "pen", 2)).toBe(4);
  });

  it("keeps the base width for mouse, touch and missing pressure", () => {
    for (const art of ["mouse", "touch", undefined]) expect(pressureWidth(0.9, art, 2)).toBe(2);
    for (const p of [0, -1, NaN, undefined]) expect(pressureWidth(p, "pen", 2)).toBe(2);
  });
});

describe("SW10 UI: pressure, palm rejection and pen-only mode on the writing sheet", () => {
  let host: HTMLDivElement;
  let root: Root;
  let breiten: Set<number>;

  beforeEach(async () => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    breiten = new Set();
    const ziel: Record<string, unknown> = {};
    ziel.stroke = () => breiten.add(ziel.lineWidth as number);
    const ctx = new Proxy(ziel, { get: (z, name) => z[name as string] ?? (() => {}) });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    // One client pixel equals one logical page unit.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 0, left: 0, x: 0, y: 0, right: SEITE_BREITE, bottom: SEITE_HOEHE, width: SEITE_BREITE, height: SEITE_HOEHE,
      toJSON: () => ({}),
    } as DOMRect);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    // A blank page keeps grid lines out of the recorded stroke widths.
    speichereSchreibblatt(erstelleSchreibblatt("SW10", "blanko"));
    await act(async () => root.render(<SchreibLeinwand blattId="SW10" autosaveMs={0} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  type Schritt = [type: "down" | "move" | "up" | "cancel", x: number, y: number, init?: PointerEventInit];

  async function zeiger(pointerType: string, pointerId: number, ...schritte: Schritt[]) {
    const live = host.querySelector('canvas[data-layer="live"]')!;
    await act(async () => {
      for (const [art, clientX, clientY, init] of schritte) {
        const oben = art === "up" || art === "cancel";
        live.dispatchEvent(
          new PointerEvent(`pointer${art}`, {
            bubbles: true, cancelable: true, pointerId, pointerType, pressure: oben ? 0 : 0.5,
            button: 0, buttons: oben ? 0 : 1, clientX, clientY, ...init,
          }),
        );
      }
    });
  }

  const zug = (y: number): Schritt[] => [["down", 100, y], ["move", 200, y], ["up", 200, y]];

  async function striche() {
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    return ladeSchreibblatt("SW10").seiten[0].striche;
  }

  const schalter = () => host.querySelector<HTMLButtonElement>('[data-testid="sb-nur-stift"]')!;

  it("varies the drawn width for a pen but not for a mouse", async () => {
    const druck: Schritt[] = [
      ["down", 100, 100, { pressure: 0.2 }],
      ["move", 150, 100, { pressure: 0.6 }],
      ["move", 200, 100, { pressure: 1 }],
      ["up", 200, 100],
    ];
    breiten.clear();
    await zeiger("mouse", 1, ...druck);
    expect([...breiten]).toEqual([2]);
    await zeiger("pen", 2, ...druck);
    expect(breiten.size).toBeGreaterThan(2);
    expect(Math.min(...breiten)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...breiten)).toBeLessThanOrEqual(4);
    expect((await striche()).map((s) => s.zeigerArt)).toEqual(["mouse", "pen"]);
  });

  it("ignores a palm that lands, moves and lifts during a pen stroke", async () => {
    await zeiger("pen", 1, ["down", 100, 100], ["move", 150, 100]);
    await zeiger("touch", 2, ["down", 400, 600], ["move", 450, 650]);
    await zeiger("pen", 1, ["move", 200, 100]);
    await zeiger("touch", 2, ["up", 450, 650]);
    await zeiger("pen", 1, ["move", 250, 100], ["up", 250, 100]);
    const alle = await striche();
    expect(alle).toHaveLength(1);
    expect(alle[0].zeigerArt).toBe("pen");
    expect(alle[0].punkte.every((p) => p.y === 100)).toBe(true);
    expect(alle[0].punkte.at(-1)!.x).toBe(250);
  });

  it.each(["stift", "rechteck"] as const)("drops a palm stroke that started before the pen (%s)", async (werkzeug) => {
    await act(async () => setzeStiftWerkzeug({ werkzeug }));
    await zeiger("touch", 2, ["down", 400, 600], ["move", 450, 650]);
    await zeiger("pen", 1, ["down", 100, 100], ["move", 200, 200]);
    await zeiger("touch", 2, ["move", 460, 660], ["up", 460, 660]);
    await zeiger("pen", 1, ["up", 200, 200]);
    expect((await striche()).map((s) => s.zeigerArt)).toEqual(["pen"]);
  });

  it("does not leave a stuck touch stroke behind when a hovering pen interrupts it", async () => {
    await zeiger("touch", 2, ["down", 400, 600], ["move", 450, 650]);
    await act(async () => meldeStiftErkannt());
    await zeiger("touch", 2, ["up", 450, 650]);
    await zeiger("mouse", 1, ...zug(100));
    expect((await striche()).map((s) => s.zeigerArt)).toEqual(["mouse"]);
  });

  it("toggles pen-only mode so touch stops drawing while pen and mouse still draw", async () => {
    expect(schalter().textContent).toBe("Nur Stift zeichnet");
    expect(schalter().getAttribute("aria-pressed")).toBe("false");
    await zeiger("touch", 1, ...zug(100));
    expect(await striche()).toHaveLength(1);

    await act(async () => schalter().click());
    expect(schalter().getAttribute("aria-pressed")).toBe("true");
    expect(leseNurStift()).toBe(true);
    await zeiger("touch", 2, ...zug(200));
    expect(await striche()).toHaveLength(1);

    await act(async () => schalter().click());
    await zeiger("touch", 3, ...zug(300));
    expect(await striche()).toHaveLength(2);

    await act(async () => schalter().click());
    await zeiger("mouse", 4, ...zug(400));
    await zeiger("pen", 5, ...zug(500));
    expect((await striche()).map((s) => s.zeigerArt)).toEqual(["touch", "touch", "mouse", "pen"]);
  });
});
