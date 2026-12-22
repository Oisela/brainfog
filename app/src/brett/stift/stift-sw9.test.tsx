// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest } from "./eingabe";
import { SEITE_BREITE, SEITE_HOEHE } from "./leinwand";
import { ladeSchreibblatt, speichereSchreibblatt, type SchreibStrich } from "./seiten";
import { stiftFarbKuerzel } from "./verlauf";
import { STIFT_FARBEN, leereStiftWerkzeugFuerTest, leseStiftWerkzeug, setzeStiftWerkzeug } from "./werkzeug";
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

describe("SW9 unit: digit shortcuts for pen colors", () => {
  it("maps 1-5 to the palette in order and ignores other keys, modifiers and text fields", () => {
    const k = (key: string, mehr: Record<string, unknown> = {}) =>
      stiftFarbKuerzel({ ctrlKey: false, metaKey: false, altKey: false, key, ...mehr });
    expect(["1", "2", "3", "4", "5"].map((z) => k(z))).toEqual(STIFT_FARBEN.map((f) => f.id));
    for (const key of ["0", "6", "a", "", " ", "F1"]) expect(k(key)).toBeNull();
    for (const mod of ["ctrlKey", "metaKey", "altKey", "isComposing", "defaultPrevented"]) {
      expect(k("2", { [mod]: true })).toBeNull();
    }
    expect(k("2", { target: document.createElement("input") })).toBeNull();
    expect(k("2", { target: document.createElement("textarea") })).toBeNull();
  });
});

describe("SW9 UI: quick color/width choice, stroke eraser undo, and page switches", () => {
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
  const gedrueckt = (gruppe: string) =>
    [...host.querySelectorAll(`${gruppe} button[aria-pressed="true"]`)].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const ids = (blattId: string, seite = 0) => ladeSchreibblatt(blattId).seiten[seite].striche.map((s) => s.id);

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

  async function zeige(blattId: string) {
    speichereSchreibblatt({
      fassung: 1, blattId, raster: "blanko", aktiveSeite: 0, aktualisiertMs: 1,
      seiten: [
        { id: "s-1", striche: [makeStrich("a", 100), makeStrich("b", 200), makeStrich("c", 500)] },
        { id: "s-2", striche: [makeStrich("d", 100), makeStrich("e", 500)] },
      ],
    });
    await act(async () => root.render(<SchreibLeinwand blattId={blattId} autosaveMs={0} />));
  }

  const warte = () => act(async () => new Promise((r) => setTimeout(r, 5)));

  it("draws with the color and width picked by digit and button", async () => {
    await zeige("WAHL");
    expect([...host.querySelectorAll(".sb-staerkewahl button")].map((b) => b.textContent)).toEqual(["Dünn", "Normal", "Dick"]);
    expect(host.querySelectorAll(".sb-farbwahl button")).toHaveLength(5);

    const ev = await taste("5");
    expect(ev.defaultPrevented).toBe(true);
    await klick(knopf('[data-staerke="dick"]'));
    expect(gedrueckt(".sb-farbwahl")).toEqual(["Stiftfarbe: Ocker"]);
    await zeiger(["pointerdown", 300, 500], ["pointermove", 350, 500], ["pointerup", 350, 500]);
    await warte();
    expect(ladeSchreibblatt("WAHL").seiten[0].striche.at(-1)).toMatchObject({ farbe: "ocker", basisBreite: 4 });
  });

  it("ignores digits in text fields, with Ctrl, and outside the sheet", async () => {
    await zeige("FELD");
    const feld = document.createElement("input");
    wurzel().appendChild(feld);
    expect((await taste("3", feld)).defaultPrevented).toBe(false);
    feld.remove();
    expect((await taste("3", wurzel(), { ctrlKey: true })).defaultPrevented).toBe(false);
    expect((await taste("3", document.body)).defaultPrevented).toBe(false);
    // React does not mirror isComposing onto its synthetic event, so this must go through the real handler.
    expect((await taste("3", wurzel(), { isComposing: true })).defaultPrevented).toBe(false);
    expect((await taste("m", wurzel(), { isComposing: true })).defaultPrevented).toBe(false);
    expect(leseStiftWerkzeug()).toMatchObject({ farbe: "ink", werkzeug: "stift" });
  });

  it("removes all strokes touched in one stroke-eraser drag as one undo/redo step", async () => {
    await zeige("RADIER");
    await act(async () => setzeStiftWerkzeug({ werkzeug: "radierer" }));
    await zeiger(["pointerdown", 60, 200], ["pointermove", 150, 200], ["pointermove", 250, 200], ["pointerup", 250, 200]);
    await warte();
    expect(ids("RADIER")).toEqual(["c"]);

    await taste("z", wurzel(), { ctrlKey: true });
    await warte();
    expect(ids("RADIER")).toEqual(["a", "b", "c"]);
    expect(knopf('[aria-label="Rückgängig"]').disabled).toBe(true);

    await taste("y", wurzel(), { ctrlKey: true });
    await warte();
    expect(ids("RADIER")).toEqual(["c"]);
    expect(knopf('[aria-label="Wiederherstellen"]').disabled).toBe(true);
  });

  it("ends the eraser drag on undo so no later stroke is erased without an undo step", async () => {
    await zeige("MITTEN");
    await act(async () => setzeStiftWerkzeug({ werkzeug: "radierer" }));
    await zeiger(["pointerdown", 60, 200], ["pointermove", 120, 200]);
    await taste("z", wurzel(), { ctrlKey: true });
    await zeiger(["pointermove", 250, 200], ["pointerup", 250, 200]);
    await warte();
    expect(ids("MITTEN")).toEqual(["a", "b", "c"]);
  });

  it("keeps erasing when undo or redo has nothing to do", async () => {
    await zeige("LEER");
    await act(async () => setzeStiftWerkzeug({ werkzeug: "radierer" }));
    await zeiger(["pointerdown", 60, 200]);
    await taste("z", wurzel(), { ctrlKey: true });
    await zeiger(["pointermove", 120, 200]);
    await taste("y", wurzel(), { ctrlKey: true });
    await zeiger(["pointermove", 250, 200], ["pointerup", 250, 200]);
    await warte();
    expect(ids("LEER")).toEqual(["c"]);
  });

  it.each([
    ["barrel button", 2, 2],
    ["eraser end", 5, 32],
  ])("restores the tool on lift after undo during a temporary eraser drag (%s)", async (_name, button, buttons) => {
    const flaeche = () => host.querySelector<HTMLElement>(".sb-flaeche")!;
    for (const zieheWeiter of [false, true]) {
      await zeige(`TEMP-${button}-${zieheWeiter}`);
      await zeiger(["pointerdown", 60, 200, { button, buttons }], ["pointermove", 120, 200, { button: -1, buttons }]);
      await taste("z", wurzel(), { ctrlKey: true });
      if (zieheWeiter) await zeiger(["pointermove", 250, 200, { button: -1, buttons }]);
      expect(flaeche().dataset.tempRadierer).toBe("true");
      await zeiger(["pointerup", 250, 200, { button }]);
      expect(flaeche().dataset.tempRadierer).toBeUndefined();
      expect(flaeche().dataset.werkzeug).toBe("stift");
      const menue = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      host.querySelector('canvas[data-layer="live"]')!.dispatchEvent(menue);
      expect(menue.defaultPrevented).toBe(true);
      await warte();
      expect(ids(`TEMP-${button}-${zieheWeiter}`)).toEqual(["a", "b", "c"]);
    }
  });

  it("keeps color, width and eraser mode across page switches and new pages", async () => {
    await zeige("SEITEN");
    await taste("2");
    await klick(knopf('[data-staerke="fein"]'));
    await taste("r");
    await klick(knopf('[data-radier-modus="punkt"]'));
    const pruefe = () => {
      expect(gedrueckt(".sb-farbwahl")).toEqual(["Stiftfarbe: Blau"]);
      expect(gedrueckt(".sb-staerkewahl")).toEqual(["Dünn"]);
      expect(gedrueckt(".sb-radierwahl")).toEqual(["Bereichs-Radierer"]);
      expect(gedrueckt(".sb-werkzeugwahl")).toEqual(["Radierer"]);
    };
    pruefe();
    await klick(knopf('[aria-label="Nächste Seite"]'));
    pruefe();

    // The area eraser splits the touched stroke on page 2 instead of removing it.
    await zeiger(["pointerdown", 100, 200], ["pointerup", 100, 200]);
    await warte();
    expect(ids("SEITEN", 1)).toHaveLength(3);

    await klick(knopf(".sb-neue-seite"));
    pruefe();
    await klick(knopf('[data-radier-modus="strich"]'));
    await klick(knopf('[aria-label="Vorherige Seite"]'));
    expect(gedrueckt(".sb-radierwahl")).toEqual(["Strich-Radierer"]);
    await zeiger(["pointerdown", 500, 200], ["pointerup", 500, 200]);
    await warte();
    expect(ids("SEITEN", 1)).toHaveLength(2);
    expect(ids("SEITEN")).toEqual(["a", "b", "c"]);
  });
});
