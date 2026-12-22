// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatiereStriche } from "./auswahl";
import { leereHandballenFuerTest } from "./eingabe";
import { SEITE_BREITE, SEITE_HOEHE } from "./leinwand";
import { ladeSchreibblatt, speichereSchreibblatt, type SchreibStrich } from "./seiten";
import { pfeilRichtung } from "./verlauf";
import { leereStiftWerkzeugFuerTest, leseStiftWerkzeug, setzeStiftWerkzeug } from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeStrich(id: string, x: number): SchreibStrich {
  return {
    id,
    punkte: [100, 200, 300].map((y) => ({ x, y, pressure: 0.5 })),
    zeigerArt: "pen",
    farbe: "ink",
    basisBreite: 2,
  };
}

describe("SW11 unit", () => {
  it("maps arrow keys to directions and ignores modifiers and text fields", () => {
    const k = (key: string, mehr: Record<string, unknown> = {}) =>
      pfeilRichtung({ ctrlKey: false, metaKey: false, altKey: false, key, ...mehr });
    expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "a"].map((t) => k(t))).toEqual([[-1, 0], [1, 0], [0, -1], [0, 1], null]);
    for (const mod of ["ctrlKey", "metaKey", "altKey", "isComposing", "defaultPrevented"]) {
      expect(k("ArrowLeft", { [mod]: true })).toBeNull();
    }
    for (const tag of ["input", "textarea", "select"]) {
      expect(k("ArrowLeft", { target: document.createElement(tag) })).toBeNull();
    }
  });

  it("returns the same array when the selection already has the style", () => {
    const alle = [makeStrich("a", 1), makeStrich("b", 2)];
    expect(formatiereStriche(alle, new Set(["a"]), { farbe: "ink", staerke: "mittel" })).toBe(alle);
    expect(formatiereStriche(alle, new Set(), { farbe: "rot" })).toBe(alle);
    const neu = formatiereStriche(alle, new Set(["a"]), { farbe: "rot" });
    expect(neu[0]).toEqual({ ...alle[0], farbe: "rot" });
    expect(neu[1]).toBe(alle[1]);
  });
});

describe("SW11 UI: restyle and nudge the selection", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    const ctx = new Proxy({} as Record<string, unknown>, { get: (ziel, name) => ziel[name as string] ?? (() => {}) });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    // One client pixel equals one logical page unit.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 0, left: 0, x: 0, y: 0, right: SEITE_BREITE, bottom: SEITE_HOEHE, width: SEITE_BREITE, height: SEITE_HOEHE,
      toJSON: () => ({}),
    } as DOMRect);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  const wurzel = () => host.querySelector<HTMLElement>(".sb-wurzel")!;
  const knopf = (selektor: string) => host.querySelector<HTMLButtonElement>(`button${selektor}`)!;
  const striche = () => ladeSchreibblatt("SW11").seiten[0].striche;
  const xy = () => striche().map((s) => [s.punkte[0].x, s.punkte[0].y]);

  async function klick(btn: HTMLButtonElement) {
    await act(async () => btn.click());
  }

  async function taste(key: string, ziel: Element = wurzel(), init: KeyboardEventInit = {}) {
    const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init });
    await act(async () => {
      ziel.dispatchEvent(ev);
    });
    return ev;
  }

  async function zeiger(...schritte: [type: string, x: number, y: number, init?: PointerEventInit][]) {
    const live = host.querySelector('canvas[data-layer="live"]')!;
    await act(async () => {
      for (const [type, clientX, clientY, init] of schritte) {
        live.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 1, pointerType: "pen", pressure: 0.5,
            button: 0, buttons: type === "pointerup" ? 0 : 1, clientX, clientY, ...init,
          }),
        );
      }
    });
  }

  const warte = () => act(async () => new Promise((r) => setTimeout(r, 5)));

  /** Shows strokes a (pen, x=100), m (marker, x=200), c (pen, x=500) and selects a and m by marquee. */
  async function zeigeMitAuswahl(marker: Partial<SchreibStrich> = {}) {
    speichereSchreibblatt({
      fassung: 1, blattId: "SW11", raster: "blanko", aktiveSeite: 0, aktualisiertMs: 1,
      seiten: [
        { id: "s-1", striche: [makeStrich("a", 100), { ...makeStrich("m", 200), art: "marker", basisBreite: 12, ...marker }, makeStrich("c", 500)] },
      ],
    });
    await act(async () => root.render(<SchreibLeinwand blattId="SW11" autosaveMs={0} />));
    await act(async () => setzeStiftWerkzeug({ werkzeug: "auswahl" }));
    await zeiger(["pointerdown", 50, 50], ["pointermove", 300, 400], ["pointerup", 300, 400]);
  }

  const undo = () => taste("z", wurzel(), { ctrlKey: true });
  const redo = () => taste("y", wurzel(), { ctrlKey: true });
  const undoLeer = () => knopf('[aria-label="Rückgängig"]').disabled;

  it("recolors all selected strokes as one undo/redo step and keeps the selection", async () => {
    await zeigeMitAuswahl();
    const farben = () => striche().map((s) => s.farbe);
    await klick(knopf('[data-farbe="rot"]'));
    await warte();
    expect(farben()).toEqual(["rot", "rot", "ink"]);
    // Same color again changes nothing and must not add an undo step.
    await klick(knopf('[data-farbe="rot"]'));
    await undo();
    await warte();
    expect(farben()).toEqual(["ink", "ink", "ink"]);
    expect(undoLeer()).toBe(true);
    await redo();
    await warte();
    expect(farben()).toEqual(["rot", "rot", "ink"]);
    await taste("2");
    await warte();
    expect(farben()).toEqual(["blau", "blau", "ink"]);
  });

  it("changes the width of pen and marker strokes as one undo/redo step", async () => {
    await zeigeMitAuswahl();
    const breiten = () => striche().map((s) => s.basisBreite);
    await klick(knopf('[data-staerke="dick"]'));
    await warte();
    expect(breiten()).toEqual([4, 24, 2]);
    await undo();
    await warte();
    expect(breiten()).toEqual([2, 12, 2]);
    expect(undoLeer()).toBe(true);
    await redo();
    await warte();
    expect(breiten()).toEqual([4, 24, 2]);
  });

  it("only sets the pen when nothing is selected", async () => {
    await zeigeMitAuswahl();
    await taste("Escape");
    await klick(knopf('[data-farbe="rot"]'));
    expect((await taste("ArrowRight")).defaultPrevented).toBe(false);
    await warte();
    expect(striche().map((s) => s.farbe)).toEqual(["ink", "ink", "ink"]);
    expect(undoLeer()).toBe(true);
    expect(leseStiftWerkzeug().farbe).toBe("rot");
  });

  it("nudges by 1 and with Shift by 10, one undo step per press", async () => {
    await zeigeMitAuswahl();
    expect((await taste("ArrowRight")).defaultPrevented).toBe(true);
    await taste("ArrowDown", wurzel(), { shiftKey: true });
    await warte();
    expect(xy()).toEqual([[101, 110], [201, 110], [500, 100]]);
    await undo();
    await warte();
    expect(xy()).toEqual([[101, 100], [201, 100], [500, 100]]);
    await redo();
    await warte();
    expect(xy()).toEqual([[101, 110], [201, 110], [500, 100]]);
    await taste("ArrowLeft");
    await taste("ArrowUp", wurzel(), { shiftKey: true });
    await warte();
    expect(xy()).toEqual([[100, 100], [200, 100], [500, 100]]);
  });

  it("joins a held key into one undo step, but starts a new one after undo", async () => {
    await zeigeMitAuswahl();
    await taste("ArrowRight");
    for (let i = 0; i < 4; i++) await taste("ArrowRight", wurzel(), { repeat: true });
    await warte();
    expect(xy()[0]).toEqual([105, 100]);
    await undo();
    await warte();
    expect(xy()[0]).toEqual([100, 100]);
    expect(undoLeer()).toBe(true);
    await taste("ArrowRight", wurzel(), { repeat: true });
    expect(undoLeer()).toBe(false);
    await undo();
    await warte();
    expect(xy()[0]).toEqual([100, 100]);
  });

  it("stops at the page edge without adding empty undo steps", async () => {
    await zeigeMitAuswahl({ punkte: [{ x: 10, y: 100, pressure: 0.5 }, { x: 10, y: 200, pressure: 0.5 }] });
    await zeiger(["pointerdown", 5, 50], ["pointermove", 300, 400], ["pointerup", 300, 400]);
    await taste("ArrowLeft", wurzel(), { shiftKey: true });
    await taste("ArrowLeft", wurzel(), { shiftKey: true });
    await warte();
    // Marker half-width is 6, so only 4 units are free.
    expect(xy()).toEqual([[96, 100], [6, 100], [500, 100]]);
    await undo();
    expect(undoLeer()).toBe(true);
  });

  it("leaves arrow keys alone in text fields, with Ctrl/Alt, and outside the sheet", async () => {
    await zeigeMitAuswahl();
    for (const tag of ["input", "textarea"]) {
      const feld = document.createElement(tag);
      wurzel().appendChild(feld);
      expect((await taste("ArrowRight", feld)).defaultPrevented).toBe(false);
      feld.remove();
    }
    expect((await taste("ArrowRight", wurzel(), { ctrlKey: true })).defaultPrevented).toBe(false);
    expect((await taste("ArrowRight", wurzel(), { altKey: true })).defaultPrevented).toBe(false);
    expect((await taste("ArrowRight", document.body)).defaultPrevented).toBe(false);
    expect(undoLeer()).toBe(true);
    expect(xy()).toEqual([[100, 100], [200, 100], [500, 100]]);
  });

  it("does not restyle or nudge during a running drag, so the drop loses nothing", async () => {
    await zeigeMitAuswahl();
    await zeiger(["pointerdown", 150, 200], ["pointermove", 170, 200]);
    await taste("ArrowDown");
    await taste("3");
    await zeiger(["pointerup", 170, 200]);
    await warte();
    expect(xy()).toEqual([[120, 100], [220, 100], [500, 100]]);
    await undo();
    expect(undoLeer()).toBe(true);
  });
});
