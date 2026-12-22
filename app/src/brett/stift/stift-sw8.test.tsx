// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dupliziereStriche } from "./auswahl";
import { leereHandballenFuerTest } from "./eingabe";
import { SEITE_BREITE, SEITE_HOEHE } from "./leinwand";
import { ladeSchreibblatt, speichereSchreibblatt, type SchreibStrich } from "./seiten";
import { STANDARD_VERLAUF_GRENZE, istDuplizierTaste } from "./verlauf";
import { leereStiftWerkzeugFuerTest, setzeStiftWerkzeug } from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeStrich(id: string, punkte: [number, number][]): SchreibStrich {
  return {
    id,
    punkte: punkte.map(([x, y]) => ({ x, y, pressure: 0.5 })),
    zeigerArt: "pen",
    farbe: "ink",
    basisBreite: 2,
  };
}

describe("SW8 unit: duplicating strokes and the Ctrl+D shortcut", () => {
  it("copies only selected strokes with new ids and an offset, keeping style and originals", () => {
    const s1: SchreibStrich = { ...makeStrich("s1", [[10, 20], [30, 40]]), art: "marker", farbe: "rot" };
    const s2 = makeStrich("s2", [[100, 100]]);
    const kopien = dupliziereStriche([s1, s2], new Set(["s1"]), 16, 16, () => "neu");
    expect(kopien).toEqual([
      { ...s1, id: "neu", punkte: [{ x: 26, y: 36, pressure: 0.5 }, { x: 46, y: 56, pressure: 0.5 }] },
    ]);
    expect(s1.punkte[0]).toEqual({ x: 10, y: 20, pressure: 0.5 });
    expect(dupliziereStriche([s1], new Set(), 16, 16, () => "neu")).toEqual([]);
  });

  it("recognizes only plain Ctrl/Cmd+D outside text fields", () => {
    const d = (mehr: Record<string, unknown> = {}) =>
      istDuplizierTaste({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "d", ...mehr });
    expect(d()).toBe(true);
    expect(d({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(d({ ctrlKey: false })).toBe(false);
    expect(d({ altKey: true })).toBe(false);
    expect(d({ shiftKey: true })).toBe(false);
    expect(d({ key: "x" })).toBe(false);
    expect(d({ isComposing: true })).toBe(false);
    expect(d({ defaultPrevented: true })).toBe(false);
    expect(d({ target: document.createElement("textarea") })).toBe(false);
  });
});

describe("SW8 UI: duplicate selection, undoable page clear, and history cap", () => {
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  const wurzel = () => host.querySelector<HTMLElement>(".sb-wurzel")!;
  const testKnopf = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  const knopf = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const striche = (blattId: string, seite = 0) => ladeSchreibblatt(blattId).seiten[seite].striche;

  async function klick(btn: HTMLButtonElement) {
    await act(async () => {
      btn.focus();
      btn.click();
    });
  }

  async function taste(key: string, ziel: Element = wurzel(), init: KeyboardEventInit = {}) {
    const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key, ...init });
    await act(async () => {
      ziel.dispatchEvent(ev);
    });
    return ev;
  }

  async function zeiger(...schritte: [type: string, x: number, y: number][]) {
    const live = host.querySelector('canvas[data-layer="live"]')!;
    await act(async () => {
      for (const [type, clientX, clientY] of schritte) {
        live.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 1, pointerType: "pen", pressure: 0.5,
            button: 0, buttons: type === "pointerup" ? 0 : 1, clientX, clientY,
          }),
        );
      }
    });
  }

  const ziehe = (von: [number, number], bis: [number, number]) =>
    zeiger(["pointerdown", ...von], ["pointermove", ...bis], ["pointerup", ...bis]);

  async function zeige(blattId: string, inhalt: SchreibStrich[], autosaveMs = 0) {
    speichereSchreibblatt({
      fassung: 1, blattId, raster: "blanko", aktiveSeite: 0, aktualisiertMs: 1,
      seiten: [{ id: "s-1", striche: inhalt }, { id: "s-2", striche: [makeStrich("andere", [[10, 10], [20, 20]])] }],
    });
    await act(async () => root.render(<SchreibLeinwand blattId={blattId} autosaveMs={autosaveMs} />));
  }

  const warte = () => act(async () => new Promise((r) => setTimeout(r, 5)));

  it("duplicates via Ctrl+D as one undo step and leaves the copy selected and movable", async () => {
    await zeige("DUP", [makeStrich("s1", [[100, 100], [160, 140]]), makeStrich("s2", [[400, 500], [460, 540]])]);
    await act(async () => setzeStiftWerkzeug({ werkzeug: "auswahl" }));
    expect(testKnopf("sb-auswahl-duplizieren")).toBeNull();
    expect((await taste("d")).defaultPrevented).toBe(false);

    await ziehe([80, 80], [200, 180]);
    const ev = await taste("d");
    await warte();
    expect(ev.defaultPrevented).toBe(true);
    expect(striche("DUP").map((s) => s.punkte[0].x)).toEqual([100, 400, 116]);
    expect(new Set(striche("DUP").map((s) => s.id)).size).toBe(3);
    expect(testKnopf("sb-auswahl-loeschen")!.textContent).toContain("1");

    // Holding the key must not flood the page.
    await taste("d", wurzel(), { repeat: true });
    await warte();
    expect(striche("DUP")).toHaveLength(3);

    // The copy moves right away, the original stays.
    await ziehe([140, 130], [190, 130]);
    await warte();
    expect(striche("DUP").map((s) => s.punkte[0].x)).toEqual([100, 400, 166]);

    await taste("z");
    await taste("z");
    await warte();
    expect(striche("DUP").map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(knopf("Rückgängig").disabled).toBe(true);
    await taste("y");
    await warte();
    expect(striche("DUP")).toHaveLength(3);
  });

  it("duplicates via button, keeps the copy on the page, and ignores Ctrl+D in text fields and mid-drag", async () => {
    await zeige("DUP2", [makeStrich("s1", [[SEITE_BREITE - 60, 100], [SEITE_BREITE - 4, 140]])]);
    await act(async () => setzeStiftWerkzeug({ werkzeug: "auswahl" }));
    await ziehe([SEITE_BREITE - 90, 80], [SEITE_BREITE - 1, 180]);

    const feld = document.createElement("input");
    wurzel().appendChild(feld);
    expect((await taste("d", feld)).defaultPrevented).toBe(false);
    feld.remove();

    await zeiger(["pointerdown", SEITE_BREITE - 30, 120], ["pointermove", SEITE_BREITE - 50, 120]);
    await taste("d");
    await zeiger(["pointerup", SEITE_BREITE - 50, 120]);
    await warte();
    expect(striche("DUP2")).toHaveLength(1);
    await taste("z");

    await klick(testKnopf("sb-auswahl-duplizieren")!);
    await warte();
    expect(striche("DUP2").map((s) => s.punkte[1].x)).toEqual([SEITE_BREITE - 4, SEITE_BREITE - 20]);
    expect(document.activeElement).toBe(wurzel());
  });

  it("clears only the current page as one undo step that Ctrl+Z restores at once", async () => {
    await zeige("LEER", [makeStrich("s1", [[100, 100], [160, 140]]), makeStrich("s2", [[400, 500], [460, 540]])]);
    await klick(testKnopf("sb-seite-leeren")!);
    await warte();
    expect(striche("LEER")).toEqual([]);
    expect(striche("LEER", 1)).toHaveLength(1);
    expect(testKnopf("sb-seite-leeren")!.disabled).toBe(true);

    // The button is disabled now, so the sheet itself must hold focus for the shortcut.
    expect(document.activeElement).toBe(wurzel());
    await taste("z", document.activeElement!);
    await warte();
    expect(striche("LEER").map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(knopf("Rückgängig").disabled).toBe(true);
  });

  it("autosaves duplicate and clear after the debounce", async () => {
    await zeige("AUTO", [makeStrich("s1", [[100, 100], [160, 140]])], 400);
    await act(async () => setzeStiftWerkzeug({ werkzeug: "auswahl" }));
    await ziehe([80, 80], [200, 180]);
    vi.useFakeTimers();
    await taste("d");
    expect(striche("AUTO")).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(400));
    expect(striche("AUTO")).toHaveLength(2);

    await klick(testKnopf("sb-seite-leeren")!);
    expect(striche("AUTO")).toHaveLength(2);
    await act(async () => vi.advanceTimersByTime(400));
    expect(striche("AUTO")).toHaveLength(0);
  });

  it("caps undo and redo at 100 steps per page", async () => {
    await zeige("CAP", []);
    const extra = 5;
    for (let i = 0; i < STANDARD_VERLAUF_GRENZE + extra; i++) await ziehe([50, 50 + i], [90, 50 + i]);
    await warte();
    expect(STANDARD_VERLAUF_GRENZE).toBe(100);
    expect(striche("CAP")).toHaveLength(105);

    let undos = 0;
    while (!knopf("Rückgängig").disabled && undos < 200) {
      await klick(knopf("Rückgängig"));
      undos++;
    }
    await warte();
    expect(undos).toBe(100);
    expect(striche("CAP")).toHaveLength(extra);

    let redos = 0;
    while (!knopf("Wiederherstellen").disabled && redos < 200) {
      await klick(knopf("Wiederherstellen"));
      redos++;
    }
    await warte();
    expect(redos).toBe(100);
    expect(striche("CAP")).toHaveLength(105);
  });
});
