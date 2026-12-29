// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uebungLiveBlick } from "../../liveblick/uebungBruecke";
import { leereHandballenFuerTest } from "./eingabe";
import { EXPORT_RAND, SEITE_BREITE, SEITE_HOEHE, exportiereSeiteAlsCanvas, inhaltsBox } from "./leinwand";
import { speichereSchreibblatt, type SchreibStrich } from "./seiten";
import { leereStiftWerkzeugFuerTest, setzeStiftWerkzeug } from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const strich = (id: string, ...xy: [number, number][]): SchreibStrich => ({
  id,
  punkte: xy.map(([x, y]) => ({ x, y, pressure: 0.5 })),
  zeigerArt: "pen",
  farbe: "ink",
  basisBreite: 2,
});
const seite = (...striche: SchreibStrich[]) => ({ id: "s", striche });
const GANZ = { minX: 0, minY: 0, maxX: SEITE_BREITE, maxY: SEITE_HOEHE };

const setTransform = vi.fn();
const toDataURL = vi.fn(function (this: HTMLCanvasElement) {
  return `data:image/png;base64,${this.width}x${this.height}`;
});

beforeEach(() => {
  setTransform.mockClear();
  const ctx = new Proxy({ setTransform } as Record<string, unknown>, {
    get: (ziel, name) => ziel[name as string] ?? (() => {}),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(toDataURL);
});
afterEach(() => vi.restoreAllMocks());

describe("SW12 content box", () => {
  it("falls back to the whole page without visible strokes", () => {
    expect(inhaltsBox([], 24)).toEqual(GANZ);
    expect(inhaltsBox([strich("leer")], 24)).toEqual(GANZ);
    expect(inhaltsBox([strich("draussen", [-300, -300], [-200, -200])], 24)).toEqual(GANZ);
  });

  it("fits one and several strokes including full-pressure width and margin", () => {
    const a = strich("a", [100, 200], [150, 260]);
    expect(inhaltsBox([a], 0)).toEqual({ minX: 98, minY: 198, maxX: 152, maxY: 262 });
    expect(inhaltsBox([a], 10)).toEqual({ minX: 88, minY: 188, maxX: 162, maxY: 272 });
    expect(inhaltsBox([a, strich("b", [400, 50])], 10)).toEqual({ minX: 88, minY: 38, maxX: 412, maxY: 272 });
  });

  it("clamps margin and strokes to the page", () => {
    expect(inhaltsBox([strich("a", [5, 5])], 24)).toEqual({ minX: 0, minY: 0, maxX: 31, maxY: 31 });
    expect(inhaltsBox([strich("a", [790, 1120], [900, 1300])], 24)).toEqual({
      minX: 764, minY: 1094, maxX: SEITE_BREITE, maxY: SEITE_HOEHE,
    });
    expect(inhaltsBox([strich("a", [100, 100])], -50)).toEqual(inhaltsBox([strich("a", [100, 100])], 0));
  });
});

describe("SW12 cropped export", () => {
  const a = strich("a", [100, 200], [150, 260]);

  it("keeps the whole page unless cropping is requested", () => {
    const canvas = exportiereSeiteAlsCanvas(seite(a), "kariert", { skala: 2 });
    expect([canvas.width, canvas.height]).toEqual([SEITE_BREITE * 2, SEITE_HOEHE * 2]);
    expect(setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
  });

  it("sizes the canvas to the content and shifts the page under it", () => {
    const canvas = exportiereSeiteAlsCanvas(seite(a), "kariert", { skala: 2, zuschnittRand: 10 });
    expect([canvas.width, canvas.height]).toEqual([74 * 2, 84 * 2]);
    expect(setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, -88 * 2, -188 * 2);
  });

  it("exports the whole page when an empty page is cropped", () => {
    const canvas = exportiereSeiteAlsCanvas(seite(), "blanko", { skala: 1, zuschnittRand: 10 });
    expect([canvas.width, canvas.height]).toEqual([SEITE_BREITE, SEITE_HOEHE]);
  });
});

describe("SW12 UI", () => {
  let host: HTMLDivElement;
  let root: Root;
  let stil: HTMLStyleElement;

  beforeEach(async () => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    // One client pixel equals one logical page unit.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 0, left: 0, x: 0, y: 0, right: SEITE_BREITE, bottom: SEITE_HOEHE, width: SEITE_BREITE, height: SEITE_HOEHE,
      toJSON: () => ({}),
    } as DOMRect);
    stil = document.createElement("style");
    stil.textContent = readFileSync("src/brett/stift/schreib-leinwand.css", "utf8");
    document.head.appendChild(stil);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    speichereSchreibblatt({
      fassung: 1, blattId: "SW12", raster: "blanko", aktiveSeite: 0, aktualisiertMs: 1,
      seiten: [
        seite(strich("a", [100, 100], [100, 300]), strich("b", [500, 100], [500, 300])),
        { id: "s-2", striche: [] },
      ],
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    stil.remove();
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  const zeige = (onExportPng?: (url: string) => void) =>
    act(async () => root.render(<SchreibLeinwand blattId="SW12" autosaveMs={0} onExportPng={onExportPng} />));
  const info = () => host.querySelector('[data-testid="sb-strich-info"]')!.textContent;
  const kreis = () => host.querySelector<HTMLElement>(".sb-radierer-vorschau")!;
  const sichtbar = () => getComputedStyle(kreis()).display !== "none";

  async function zeiger(type: string, x: number, y: number, init: PointerEventInit = {}) {
    await act(async () => {
      host.querySelector('canvas[data-layer="live"]')!.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: "pen", pressure: 0.5,
          button: 0, buttons: type === "pointerdown" ? 1 : 0, clientX: x, clientY: y, ...init,
        }),
      );
    });
  }

  it("shows the eraser circle at the pointer and hides it on leave and for other tools", async () => {
    await zeige();
    await zeiger("pointermove", 300, 400);
    expect(sichtbar()).toBe(false);

    await act(async () => setzeStiftWerkzeug({ werkzeug: "radierer" }));
    await zeiger("pointermove", 397, 561.5);
    expect(sichtbar()).toBe(true);
    expect(kreis().style.transform).toBe("translate3d(397px, 561.5px, 0) translate(-50%, -50%)");
    expect(parseFloat(kreis().style.width)).toBeCloseTo((28 / SEITE_BREITE) * 100, 3);

    // React delegates pointerleave through pointerout.
    await zeiger("pointerout", 900, 400, { relatedTarget: document.body });
    expect(sichtbar()).toBe(false);
    await zeiger("pointerdown", 300, 700);
    expect(sichtbar()).toBe(true);
    await zeiger("pointerup", 300, 700);

    await act(async () => setzeStiftWerkzeug({ werkzeug: "stift" }));
    expect(sichtbar()).toBe(false);
  });

  it("shows the circle for the temporary stylus eraser", async () => {
    await zeige();
    await zeiger("pointermove", 300, 400, { buttons: 32 });
    expect(sichtbar()).toBe(true);
    await zeiger("pointermove", 300, 400);
    expect(sichtbar()).toBe(false);
  });

  it("counts strokes of the page, selected strokes and updates after erasing", async () => {
    await zeige();
    expect(info()).toBe("2 Striche");
    await act(async () => setzeStiftWerkzeug({ werkzeug: "auswahl" }));
    await zeiger("pointerdown", 50, 50);
    await zeiger("pointermove", 200, 400, { buttons: 1 });
    await zeiger("pointerup", 200, 400);
    expect(info()).toBe("1 von 2 ausgewählt");

    await act(async () => setzeStiftWerkzeug({ werkzeug: "radierer" }));
    await zeiger("pointerdown", 100, 200);
    await zeiger("pointerup", 100, 200);
    expect(info()).toBe("1 Strich");

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Nächste Seite"]')!.click());
    expect(info()).toBe("0 Striche");
  });

  it("crops the PNG button export to the written area", async () => {
    const onExport = vi.fn();
    await zeige(onExport);
    await act(async () => host.querySelector<HTMLButtonElement>(".sb-export-png")!.click());
    const b = (404 + 2 * EXPORT_RAND) * 2;
    const h = (204 + 2 * EXPORT_RAND) * 2;
    expect(onExport.mock.calls[0][0]).toBe(`data:image/png;base64,${b}x${h}`);
  });

  it("keeps live view frames page-sized so the core can diff consecutive frames", async () => {
    const frames: string[] = [];
    const abmelden = uebungLiveBlick.registriereHost(() => {}, {
      starten: async (_wunsch, url) => (frames.push(url), true),
      frame: async (url) => void frames.push(url),
      stoppen: async () => {},
    });
    try {
      await act(async () => root.render(<SchreibLeinwand blattId="SW12" autosaveMs={0} liveBlickPauseMs={0} />));
      await act(async () => host.querySelector<HTMLButtonElement>(".sb-liveblick-knopf")!.click());
      await zeiger("pointerdown", 300, 800);
      await zeiger("pointermove", 400, 900, { buttons: 1 });
      await zeiger("pointerup", 400, 900);
      await act(async () => vi.waitFor(() => expect(frames.length).toBeGreaterThan(1)));
      expect(info()).toBe("3 Striche");
      const ganz = `data:image/png;base64,${SEITE_BREITE}x${SEITE_HOEHE}`;
      expect(new Set(frames)).toEqual(new Set([ganz]));
    } finally {
      await act(async () => abmelden());
    }
  });
});
