// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import { BEISPIEL } from "../beispiel";
import { BrettFlaeche } from "../BrettFlaeche";
import { leereBrett } from "../leeren";
import { StrichKachel } from "../kacheln/Strich";
import { LoesungsblattKachel, type Loesungsblatt } from "../kacheln/Loesungsblatt";
import { gegenteil, gegenteilAlle, strich, werkzeug } from "../werkzeug";
import { NUR_STIFT_KEY, handballenStand, leereHandballenFuerTest } from "./eingabe";

const invokeMock = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STRICH_A: Extract<BrettLiegend, { art: "strich" }> = {
  art: "strich",
  id: "STRICH_A",
  wer: "ich",
  punkte: [
    [10, 10],
    [20, 10],
    [30, 10],
  ],
};

const STRICH_B: Extract<BrettLiegend, { art: "strich" }> = {
  art: "strich",
  id: "STRICH_B",
  wer: "ich",
  punkte: [
    [10, 40],
    [20, 40],
    [30, 40],
  ],
};

const STRICH_C: Extract<BrettLiegend, { art: "strich" }> = {
  art: "strich",
  id: "STRICH_C",
  wer: "ich",
  punkte: [
    [10, 70],
    [30, 70],
  ],
};

const STRICH_TUTOR: Extract<BrettLiegend, { art: "strich" }> = {
  art: "strich",
  id: "STRICH_T",
  wer: "tutor",
  punkte: [
    [10, 12],
    [30, 12],
  ],
};

const STAND: BrettStand = {
  ...BEISPIEL,
  id: "STIFT_BRETT",
  titel: "Übungsblatt",
  elemente: [STRICH_A, STRICH_B, STRICH_C, STRICH_TUTOR],
  verbindungen: [],
  schritte: [],
};

function makePointer(
  type: string,
  init: PointerEventInit & { coalesced?: PointerEventInit[] } = {},
): PointerEvent {
  const { coalesced, ...rest } = init;
  const ev = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    button: 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    pointerType: "pen",
    ...rest,
  });
  if (coalesced) {
    Object.defineProperty(ev, "getCoalescedEvents", {
      value: () =>
        coalesced.map(
          (c) =>
            new PointerEvent(type, {
              bubbles: false,
              pointerId: rest.pointerId ?? 1,
              pointerType: rest.pointerType ?? "pen",
              ...c,
            }),
        ),
    });
  }
  return ev;
}

describe("Windows Stylus Engine integration on BrettFlaeche, StrichKachel and Loesungsblatt", () => {
  let host: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);

  beforeEach(async () => {
    localStorage.clear();
    leereHandballenFuerTest();
    werkzeug.leere();
    werkzeug.setze("schieben");
    aendern.mockReset().mockResolvedValue(STAND);
    invokeMock.mockReset().mockResolvedValue(null);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
    leereHandballenFuerTest();
    werkzeug.leere();
  });

  const renderBoard = async (stand: BrettStand = STAND) => {
    await act(async () => root.render(<BrettFlaeche stand={stand} aendern={aendern} />));
  };
  const raum = () => host.querySelector<HTMLElement>(".brett-raum")!;
  const worldToClient = (wx: number, wy: number): [number, number] => {
    const transform = host.querySelector<HTMLElement>(".brett-welt")!.style.transform;
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([^)]+)\)/.exec(transform);
    const [tx, ty, k] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 1];
    return [wx * k + tx, wy * k + ty];
  };

  it("uses getCoalescedEvents for high-res pen drawing, scales pressure width, and renders smooth quadratic paths", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    const [x0, y0] = worldToClient(0, 0);
    const [x1, y1] = worldToClient(20, 15);
    const [x2, y2] = worldToClient(40, 5);
    const [x3, y3] = worldToClient(60, 20);

    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { clientX: x0, clientY: y0, pressure: 0.2 }));
    });
    await act(async () => {
      raum().dispatchEvent(
        makePointer("pointermove", {
          clientX: x2,
          clientY: y2,
          pressure: 0.9,
          coalesced: [
            { clientX: x1, clientY: y1, pressure: 0.7 },
            { clientX: x2, clientY: y2, pressure: 0.9 },
          ],
        }),
      );
    });

    // Live stroke renders smooth pressure-sensitive SVG paths (not polygonal polyline).
    const livePaths = host.querySelectorAll(".brett-spur.stift path");
    expect(livePaths.length).toBeGreaterThanOrEqual(2);
    expect([...livePaths].some((p) => (p.getAttribute("d") ?? "").includes("Q"))).toBe(true);

    await act(async () => {
      raum().dispatchEvent(makePointer("pointerup", { clientX: x3, clientY: y3, pressure: 0 }));
    });

    expect(aendern).toHaveBeenCalledTimes(1);
    const ev = aendern.mock.calls[0][0] as {
      art: string;
      element: { art: string; punkte: [number, number][]; breite?: number };
    };
    expect(ev.art).toBe("brett_lege");
    expect(ev.element.art).toBe("strich");
    // Coalesced intermediate point (2, 1.5) is captured between start and end!
    expect(ev.element.punkte.length).toBeGreaterThanOrEqual(4);
    // Heavy pen pressure produced a wider persisted width than default 0.2.
    expect(ev.element.breite).toBeDefined();
    expect(ev.element.breite!).toBeGreaterThan(0.2);

    // Persisted StrichKachel renders multi-point strokes as smooth quadratic Bézier curves.
    const strichHost = document.createElement("div");
    const strichRoot = createRoot(strichHost);
    await act(async () =>
      strichRoot.render(
        <StrichKachel
          el={{ art: "strich", id: "S_SMOOTH", punkte: ev.element.punkte, breite: ev.element.breite }}
        />,
      ),
    );
    expect(strichHost.querySelector("path")?.getAttribute("d")).toContain("Q");
    await act(async () => strichRoot.unmount());
  });

  it("applies automatic palm rejection once pen is used and manual 'Nur Stift' toggle across board and Loesungsblatt", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    // Before pen or toggle: touch can draw.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "touch", clientX: 50, clientY: 50, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "touch", clientX: 90, clientY: 50, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "touch", clientX: 90, clientY: 50, pressure: 0 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    aendern.mockClear();

    // Toggle "Nur Stift" on in the stylus bar: touch is immediately ignored and persisted.
    const nurStiftBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="brett-nur-stift"]')!;
    expect(nurStiftBtn()).not.toBeNull();
    expect(nurStiftBtn().getAttribute("aria-pressed")).toBe("false");
    expect(nurStiftBtn().getAttribute("title")).toContain("Nur Stift");

    await act(async () => nurStiftBtn().click());
    expect(nurStiftBtn().getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("an");

    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "touch", clientX: 50, clientY: 60 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "touch", clientX: 90, clientY: 60 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "touch", clientX: 90, clientY: 60 }));
    });
    expect(aendern).not.toHaveBeenCalled();

    // Turn manual toggle off, then draw once with pen -> automatic palm rejection ignores subsequent touch.
    await act(async () => nurStiftBtn().click());
    expect(nurStiftBtn().getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 50, clientY: 70, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 90, clientY: 70, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 90, clientY: 70, pressure: 0 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    aendern.mockClear();

    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "touch", clientX: 50, clientY: 80 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "touch", clientX: 90, clientY: 80 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "touch", clientX: 90, clientY: 80 }));
    });
    expect(aendern).not.toHaveBeenCalled();

    // Loesungsblatt bar also exposes a synchronized "Nur Stift" toggle.
    const blatt: Loesungsblatt = { id: "LB1", titel: "Aufgabe 1", sprache: "de", fassung: 1, abschnitte: [] };
    invokeMock.mockImplementation(async (cmd) => (cmd === "loesungsblatt_lesen" ? blatt : null));
    const lbHost = document.createElement("div");
    const lbRoot = createRoot(lbHost);
    await act(async () =>
      lbRoot.render(
        <LoesungsblattKachel
          el={{ art: "loesungsblatt", id: "L1", ziel: "LB1", x: 0, y: 0, b: 40, h: 60 }}
          style={{ width: 400 }}
        />,
      ),
    );
    await vi.waitFor(() => expect(lbHost.querySelector(".lb-nur-stift")).not.toBeNull());
    const lbBtn = lbHost.querySelector<HTMLButtonElement>(".lb-nur-stift")!;
    expect(lbBtn.getAttribute("aria-pressed")).toBe("false");
    await act(async () => lbBtn.click());
    expect(lbBtn.getAttribute("aria-pressed")).toBe("true");
    expect(nurStiftBtn().getAttribute("aria-pressed")).toBe("true");
    await act(async () => lbRoot.unmount());
  });

  it("erases whole strokes geometrically with toolbar eraser and temporarily with stylus tail/side buttons without losing chosen tool", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    // 1. Stylus tail eraser (button 5 / buttons 32) sweeps across STRICH_A while tool stays "stift".
    const [ax0, ay0] = worldToClient(150, 80);
    const [ax1, ay1] = worldToClient(150, 120);
    const efp = vi.spyOn(document, "elementFromPoint").mockReturnValue(raum());
    try {
      await act(async () => {
        raum().dispatchEvent(
          makePointer("pointerdown", { pointerType: "pen", button: 5, buttons: 32, clientX: ax0, clientY: ay0 }),
        );
        raum().dispatchEvent(
          makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 32, clientX: ax1, clientY: ay1 }),
        );
        raum().dispatchEvent(
          makePointer("pointerup", { pointerType: "pen", button: 5, buttons: 0, clientX: ax1, clientY: ay1 }),
        );
      });
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "STRICH_A" });
      // Selected tool was NOT overwritten!
      expect(werkzeug.wahl()).toBe("stift");

      // 2. Pen side button (pointerType "pen", buttons & 2) sweeps across STRICH_B, tool stays "stift".
      aendern.mockClear();
      const [bx0, by0] = worldToClient(200, 380);
      const [bx1, by1] = worldToClient(200, 420);
      await act(async () => {
        raum().dispatchEvent(
          makePointer("pointerdown", { pointerType: "pen", button: 2, buttons: 2, clientX: bx0, clientY: by0 }),
        );
        raum().dispatchEvent(
          makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 2, clientX: bx1, clientY: by1 }),
        );
        raum().dispatchEvent(
          makePointer("pointerup", { pointerType: "pen", button: 2, buttons: 0, clientX: bx1, clientY: by1 }),
        );
      });
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "STRICH_B" });
      expect(werkzeug.wahl()).toBe("stift");
    } finally {
      efp.mockRestore();
    }

    // 3. Toolbar stroke eraser hits STRICH_C geometrically even when elementFromPoint returns empty surface,
    //    and never deletes tutor stroke STRICH_T.
    aendern.mockClear();
    await act(async () => werkzeug.setze("radierer"));
    const [cx0, cy0] = worldToClient(200, 680);
    const [cx1, cy1] = worldToClient(200, 720);
    const efp2 = vi.spyOn(document, "elementFromPoint").mockReturnValue(raum());
    try {
      await act(async () => {
        raum().dispatchEvent(makePointer("pointerdown", { button: 0, buttons: 1, clientX: cx0, clientY: cy0 }));
        raum().dispatchEvent(makePointer("pointermove", { button: -1, buttons: 1, clientX: cx1, clientY: cy1 }));
        raum().dispatchEvent(makePointer("pointerup", { button: 0, buttons: 0, clientX: cx1, clientY: cy1 }));
      });
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "STRICH_C" });
    } finally {
      efp2.mockRestore();
    }
  });

  it("supports full Undo and Redo via buttons and keyboard shortcuts (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z) across draw, erase, and clear", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    // Draw one stroke.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { clientX: 100, clientY: 100, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointermove", { clientX: 140, clientY: 100, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointerup", { clientX: 140, clientY: 100, pressure: 0 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    const firstId = (aendern.mock.calls[0][0] as { element: { id: string } }).element.id;
    expect(werkzeug.tiefe(STAND.id)).toBe(1);
    expect(werkzeug.redoTiefe(STAND.id)).toBe(0);

    // Undo via Ctrl+Z -> deletes firstId, enables Redo button.
    aendern.mockClear();
    await act(async () => {
      raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }));
    });
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(1));
    expect(aendern.mock.calls[0][0]).toEqual({ art: "brett_weg", wer: "ich", id: firstId });
    expect(werkzeug.redoTiefe(STAND.id)).toBe(1);

    // Redo via Ctrl+Y -> lays stroke again with a fresh ID (never reuses firstId).
    aendern.mockClear();
    await act(async () => {
      raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }));
    });
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(1));
    const redoneId = (aendern.mock.calls[0][0] as { element: { id: string; art: string } }).element.id;
    expect(redoneId).not.toBe(firstId);
    expect((aendern.mock.calls[0][0] as { element: { art: string } }).element.art).toBe("strich");
    expect(werkzeug.redoTiefe(STAND.id)).toBe(0);
    expect(werkzeug.tiefe(STAND.id)).toBe(1);

    // Undo via button -> deletes redoneId; Redo via Ctrl+Shift+Z -> lays under a third fresh ID.
    aendern.mockClear();
    const undoBtn = host.querySelector<HTMLButtonElement>('.brett-stift-leiste button[aria-label="Rückgängig"]')!;
    const redoBtn = host.querySelector<HTMLButtonElement>('.brett-stift-leiste button[aria-label="Wiederherstellen"]')!;
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);
    await act(async () => undoBtn.click());
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: redoneId }));
    expect(redoBtn.disabled).toBe(false);

    aendern.mockClear();
    await act(async () => {
      raum().dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: "Z" }),
      );
    });
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(1));
    const thirdId = (aendern.mock.calls[0][0] as { element: { id: string } }).element.id;
    expect(thirdId).not.toBe(firstId);
    expect(thirdId).not.toBe(redoneId);

    // Stroke erase -> Undo restores stroke under fresh ID -> Redo erases that restored stroke.
    aendern.mockClear();
    await act(async () => werkzeug.setze("radierer"));
    const [ex0, ey0] = worldToClient(150, 80);
    const [ex1, ey1] = worldToClient(150, 120);
    const efp = vi.spyOn(document, "elementFromPoint").mockReturnValue(raum());
    try {
      await act(async () => {
        raum().dispatchEvent(makePointer("pointerdown", { button: 0, buttons: 1, clientX: ex0, clientY: ey0 }));
        raum().dispatchEvent(makePointer("pointermove", { button: -1, buttons: 1, clientX: ex1, clientY: ey1 }));
        raum().dispatchEvent(makePointer("pointerup", { button: 0, buttons: 0, clientX: ex1, clientY: ey1 }));
      });
    } finally {
      efp.mockRestore();
    }
    expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: "STRICH_A" });

    aendern.mockClear();
    await act(async () => {
      raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }));
    });
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(1));
    const restoredStrokeId = (aendern.mock.calls[0][0] as { element: { id: string; art: string } }).element.id;
    expect(restoredStrokeId).not.toBe("STRICH_A");
    expect((aendern.mock.calls[0][0] as { element: { art: string } }).element.art).toBe("strich");

    aendern.mockClear();
    await act(async () => {
      raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }));
    });
    await vi.waitFor(() =>
      expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: restoredStrokeId }),
    );

    // Clear board (`leereBrett`) -> Undo restores -> Redo clears again!
    const events: Record<string, unknown>[] = [];
    const fakeApi = {
      lesen: async () => STAND,
      anhaengen: async (_id: string, e: Record<string, unknown>) => {
        events.push(e);
        return STAND;
      },
      verlauf: async () => [],
      beiVerlauf: async () => () => {},
      beiAenderung: async () => () => {},
    };
    await act(async () => werkzeug.leere());
    await act(async () => leereBrett(fakeApi as never, STAND.id));
    expect(events.map((e) => e.art)).toEqual(["brett_weg", "brett_weg", "brett_weg", "brett_weg"]);

    events.length = 0;
    await act(async () => werkzeug.zurueck(STAND.id, async (e) => void events.push(e)));
    expect(events.map((e) => e.art)).toEqual(["brett_lege", "brett_lege", "brett_lege", "brett_lege"]);
    const restoredIds = events.map((e) => (e.element as { id: string }).id);

    events.length = 0;
    await act(async () => werkzeug.vorwaerts(STAND.id, async (e) => void events.push(e)));
    expect(events).toEqual(restoredIds.map((id) => ({ art: "brett_weg", wer: "ich", id })));
  });

  it("preserves ersetzt chain across draw -> erase -> Undo x2 -> Redo x2 -> Undo x2 (and repeated rounds)", async () => {
    const live = new Set<string>();
    const seen = new Set<string>();
    const apply = async (ev: Record<string, unknown>) => {
      if (ev.art === "brett_lege") {
        const id = (ev.element as { id: string }).id;
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        live.add(id);
      } else if (ev.art === "brett_weg") {
        const id = String(ev.id);
        // Core refuses removing an ID that does not currently lie on the board.
        expect(live.has(id)).toBe(true);
        live.delete(id);
      }
    };

    // 1. Draw S1.
    const s1Ev = strich([[10, 10], [30, 10]], "S1")!;
    await apply(s1Ev);
    werkzeug.merke("CHAIN", gegenteil(s1Ev, { ...STAND, elemente: [] }, () => "UNUSED"), [s1Ev]);
    expect([...live]).toEqual(["S1"]);

    // 2. Erase S1.
    const wegS1 = { art: "brett_weg", wer: "ich", id: "S1" };
    const standWithS1: BrettStand = {
      ...STAND,
      elemente: [{ art: "strich", id: "S1", wer: "ich", punkte: [[1, 1], [3, 1]] }],
    };
    const gWeg = gegenteil(wegS1, standWithS1, () => "S2");
    await apply(wegS1);
    werkzeug.merke("CHAIN", gWeg, [wegS1]);
    expect([...live]).toEqual([]);

    // 3. Undo x2 -> restores S2, then removes S2.
    await werkzeug.zurueck("CHAIN", apply);
    expect([...live]).toEqual(["S2"]);
    await werkzeug.zurueck("CHAIN", apply);
    expect([...live]).toEqual([]);

    // 4. Redo x2 -> lays S3, then removes S3.
    await werkzeug.vorwaerts("CHAIN", apply);
    expect(live.size).toBe(1);
    const s3 = [...live][0];
    expect(s3).not.toBe("S1");
    expect(s3).not.toBe("S2");
    await werkzeug.vorwaerts("CHAIN", apply);
    expect([...live]).toEqual([]);

    // 5. Undo x2 -> restores S4, then removes S4 (never tries stale S3!).
    await werkzeug.zurueck("CHAIN", apply);
    expect(live.size).toBe(1);
    const s4 = [...live][0];
    expect(s4).not.toBe(s3);
    await werkzeug.zurueck("CHAIN", apply);
    expect([...live]).toEqual([]);

    // 6. Second round: Redo x2 -> Undo x2 stays consistent too.
    await werkzeug.vorwaerts("CHAIN", apply);
    expect(live.size).toBe(1);
    await werkzeug.vorwaerts("CHAIN", apply);
    expect([...live]).toEqual([]);
    await werkzeug.zurueck("CHAIN", apply);
    expect(live.size).toBe(1);
    await werkzeug.zurueck("CHAIN", apply);
    expect([...live]).toEqual([]);
  });

  it("extends existing ersetzt chain instead of overwriting it (Scenario A: move after erase-undo; Scenario B: erase twice after undo)", async () => {
    // Scenario A: draw S1 -> erase S1 -> Undo (S2) -> move S2 -> Undo x2 -> Redo x2 -> Undo x2.
    const liveA = new Set<string>();
    const seenA = new Set<string>();
    const applyA = async (ev: Record<string, unknown>) => {
      if (ev.art === "brett_lege") {
        const id = (ev.element as { id: string }).id;
        expect(seenA.has(id)).toBe(false);
        seenA.add(id);
        liveA.add(id);
      } else if (ev.art === "brett_weg") {
        const id = String(ev.id);
        expect(liveA.has(id)).toBe(true);
        liveA.delete(id);
      } else if (ev.art === "brett_aendere") {
        expect(liveA.has(String(ev.id))).toBe(true);
      }
    };

    const s1A = strich([[10, 10], [30, 10]], "SA1")!;
    await applyA(s1A);
    werkzeug.merke("SCEN_A", gegenteil(s1A, { ...STAND, elemente: [] }, () => "U"), [s1A]);

    const wegSA1 = { art: "brett_weg", wer: "ich", id: "SA1" };
    const standSA1: BrettStand = {
      ...STAND,
      elemente: [{ art: "strich", id: "SA1", wer: "ich", punkte: [[1, 1], [3, 1]] }],
    };
    await applyA(wegSA1);
    werkzeug.merke("SCEN_A", gegenteil(wegSA1, standSA1, () => "SA2"), [wegSA1]);

    // Undo erase -> restores SA2.
    await werkzeug.zurueck("SCEN_A", applyA);
    expect([...liveA]).toEqual(["SA2"]);

    // Move SA2 -> clears redo branch, records brett_aendere referencing SA2.
    const moveSA2 = { art: "brett_aendere", wer: "ich", id: "SA2", felder: { punkte: [[2, 2], [4, 2]] } };
    const standSA2: BrettStand = {
      ...STAND,
      elemente: [{ art: "strich", id: "SA2", wer: "ich", punkte: [[1, 1], [3, 1]] }],
    };
    await applyA(moveSA2);
    werkzeug.merke("SCEN_A", gegenteil(moveSA2, standSA2, () => "U"), [moveSA2]);

    // Undo move, Undo draw -> board empty.
    await werkzeug.zurueck("SCEN_A", applyA);
    await werkzeug.zurueck("SCEN_A", applyA);
    expect([...liveA]).toEqual([]);

    // Redo draw -> lays SA3; Redo move -> must target SA3 (not stale SA2).
    const appliedA: Record<string, unknown>[] = [];
    const trackA = async (ev: Record<string, unknown>) => {
      appliedA.push(ev);
      await applyA(ev);
    };
    await werkzeug.vorwaerts("SCEN_A", trackA);
    const sa3 = [...liveA][0];
    expect(sa3).not.toBe("SA1");
    expect(sa3).not.toBe("SA2");
    await werkzeug.vorwaerts("SCEN_A", trackA);
    expect(appliedA.at(-1)).toMatchObject({ art: "brett_aendere", id: sa3 });

    // Undo x2 after Redo x2 stays clean.
    await werkzeug.zurueck("SCEN_A", applyA);
    await werkzeug.zurueck("SCEN_A", applyA);
    expect([...liveA]).toEqual([]);

    // Scenario B: draw SB1 -> erase SB1 -> Undo (SB2) -> erase SB2 -> Undo x2 -> Redo x2 -> Undo x2.
    const liveB = new Set<string>();
    const seenB = new Set<string>();
    const applyB = async (ev: Record<string, unknown>) => {
      if (ev.art === "brett_lege") {
        const id = (ev.element as { id: string }).id;
        expect(seenB.has(id)).toBe(false);
        seenB.add(id);
        liveB.add(id);
      } else if (ev.art === "brett_weg") {
        const id = String(ev.id);
        expect(liveB.has(id)).toBe(true);
        liveB.delete(id);
      }
    };

    const s1B = strich([[10, 10], [30, 10]], "SB1")!;
    await applyB(s1B);
    werkzeug.merke("SCEN_B", gegenteil(s1B, { ...STAND, elemente: [] }, () => "U"), [s1B]);

    const wegSB1 = { art: "brett_weg", wer: "ich", id: "SB1" };
    const standSB1: BrettStand = {
      ...STAND,
      elemente: [{ art: "strich", id: "SB1", wer: "ich", punkte: [[1, 1], [3, 1]] }],
    };
    await applyB(wegSB1);
    werkzeug.merke("SCEN_B", gegenteil(wegSB1, standSB1, () => "SB2"), [wegSB1]);

    // Undo erase -> restores SB2.
    await werkzeug.zurueck("SCEN_B", applyB);
    expect([...liveB]).toEqual(["SB2"]);

    // Erase SB2 again -> ersetzt becomes SB1 -> SB2 -> SB3.
    const wegSB2 = { art: "brett_weg", wer: "ich", id: "SB2" };
    const standSB2: BrettStand = {
      ...STAND,
      elemente: [{ art: "strich", id: "SB2", wer: "ich", punkte: [[1, 1], [3, 1]] }],
    };
    await applyB(wegSB2);
    werkzeug.merke("SCEN_B", gegenteil(wegSB2, standSB2, () => "SB3"), [wegSB2]);

    // Undo erase (lays SB3), Undo draw (removes SB3).
    await werkzeug.zurueck("SCEN_B", applyB);
    expect([...liveB]).toEqual(["SB3"]);
    await werkzeug.zurueck("SCEN_B", applyB);
    expect([...liveB]).toEqual([]);

    // Redo draw (lays SB4), Redo erase (must remove live SB4, not stale SB3).
    await werkzeug.vorwaerts("SCEN_B", applyB);
    expect(liveB.size).toBe(1);
    const sb4 = [...liveB][0];
    expect(sb4).not.toBe("SB3");
    await werkzeug.vorwaerts("SCEN_B", applyB);
    expect([...liveB]).toEqual([]);

    // Undo x2 after Redo x2 restores SB5 then removes SB5 cleanly.
    await werkzeug.zurueck("SCEN_B", applyB);
    expect(liveB.size).toBe(1);
    await werkzeug.zurueck("SCEN_B", applyB);
    expect([...liveB]).toEqual([]);
  });

  it("keeps ersetzt mappings for already-written events on partial failure in vorwaerts() and undoes both cleanly after retry", async () => {
    const live = new Set<string>();
    const a1 = strich([[10, 10], [20, 10]], "A1")!;
    const b1 = strich([[10, 20], [20, 20]], "B1")!;
    live.add("A1");
    live.add("B1");
    werkzeug.merke("PARTIAL", gegenteilAlle([a1, b1], { ...STAND, elemente: [] }, () => "X"), [a1, b1]);

    // Undo removes A1 and B1.
    await werkzeug.zurueck("PARTIAL", async (ev) => {
      expect(ev.art).toBe("brett_weg");
      expect(live.delete(String(ev.id))).toBe(true);
    });
    expect([...live]).toEqual([]);

    // Redo: 1st write (A2) succeeds, 2nd write fails.
    const written: Record<string, unknown>[] = [];
    let calls = 0;
    await expect(
      werkzeug.vorwaerts("PARTIAL", async (ev) => {
        calls++;
        if (calls === 2) throw new Error("write failed");
        written.push(ev);
        live.add((ev.element as { id: string }).id);
      }),
    ).rejects.toThrow("write failed");
    expect(written).toHaveLength(1);
    const a2 = (written[0].element as { id: string }).id;
    expect(a2).not.toBe("A1");
    expect([...live]).toEqual([a2]);

    // Retry Redo: executes only the 2nd event (B3), does not re-write A.
    const retried: Record<string, unknown>[] = [];
    await werkzeug.vorwaerts("PARTIAL", async (ev) => {
      retried.push(ev);
      live.add((ev.element as { id: string }).id);
    });
    expect(retried).toHaveLength(1);
    const b3 = (retried[0].element as { id: string }).id;
    expect(b3).not.toBe("B1");
    expect([...live]).toEqual([a2, b3]);

    // Subsequent Undo removes A2 and B3 (never stale A1 or B1).
    const undone: Record<string, unknown>[] = [];
    await werkzeug.zurueck("PARTIAL", async (ev) => {
      undone.push(ev);
      expect(live.delete(String(ev.id))).toBe(true);
    });
    expect(undone).toEqual([
      { art: "brett_weg", wer: "ich", id: a2 },
      { art: "brett_weg", wer: "ich", id: b3 },
    ]);
    expect([...live]).toEqual([]);
  });

  it("allows normal pen contextmenu in schieben mode while suppressing contextmenu during/after pen side-button erasing", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("schieben"));

    // 1. Normal pen contextmenu (e.g. long-press) opens the board menu.
    const normalPenCtx = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 });
    Object.defineProperty(normalPenCtx, "pointerType", { value: "pen" });
    await act(async () => void raum().dispatchEvent(normalPenCtx));
    expect(host.querySelector('[role="menu"]')?.textContent).toContain("Text einfügen");

    // Close menu via Escape.
    await act(async () => void host.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    expect(host.querySelector('[role="menu"]')).toBeNull();

    // 2. Pen side-button erase suppresses contextmenu both during drag and right after pointerup.
    const efp = vi.spyOn(document, "elementFromPoint").mockReturnValue(raum());
    try {
      await act(async () => {
        raum().dispatchEvent(
          makePointer("pointerdown", { pointerType: "pen", button: 2, buttons: 2, clientX: 80, clientY: 80 }),
        );
      });
      const duringCtx = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 });
      await act(async () => void raum().dispatchEvent(duringCtx));
      expect(duringCtx.defaultPrevented).toBe(true);
      expect(host.querySelector('[role="menu"]')).toBeNull();

      await act(async () => {
        raum().dispatchEvent(
          makePointer("pointerup", { pointerType: "pen", button: 2, buttons: 0, clientX: 80, clientY: 80 }),
        );
      });
      const afterCtx = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 });
      await act(async () => void raum().dispatchEvent(afterCtx));
      expect(afterCtx.defaultPrevented).toBe(true);
      expect(host.querySelector('[role="menu"]')).toBeNull();
    } finally {
      efp.mockRestore();
    }
  });

  it("does not show the tutor-protected notice when erasing an own stroke over a tutor tile", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("radierer"));

    const tutorEl = host.querySelector<HTMLElement>('[data-id="STRICH_T"]')!;
    const [ax, ay] = worldToClient(150, 100);
    const efp = vi.spyOn(document, "elementFromPoint").mockReturnValue(tutorEl);
    try {
      await act(async () => {
        raum().dispatchEvent(makePointer("pointerdown", { button: 0, buttons: 1, clientX: ax, clientY: ay }));
        raum().dispatchEvent(makePointer("pointerup", { button: 0, buttons: 0, clientX: ax, clientY: ay }));
      });
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "STRICH_A" });
      expect(host.querySelector('[role="status"].brett-hinweis')).toBeNull();
    } finally {
      efp.mockRestore();
    }
  });

  it("resets Nur-Stift and stylus tool bar when switching to another whiteboard (#2763)", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    const nurStiftBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="brett-nur-stift"]');
    expect(nurStiftBtn()).not.toBeNull();
    await act(async () => nurStiftBtn()!.click());
    expect(nurStiftBtn()!.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("an");

    // 1. Switch board via prop update (same BrettFlaeche instance).
    const zweitesBrett: BrettStand = { ...STAND, id: "STIFT_B2", titel: "Zweites Brett" };
    await renderBoard(zweitesBrett);
    expect(nurStiftBtn()).toBeNull();
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("aus");
    expect(werkzeug.wahl()).toBe("schieben");

    // 2. Activate Nur-Stift again on board 2, then unmount and mount board 3 (as TutorSeite does via key={brett.brett}).
    await act(async () => werkzeug.setze("stift"));
    await act(async () => nurStiftBtn()!.click());
    expect(nurStiftBtn()!.getAttribute("aria-pressed")).toBe("true");

    await act(async () => root.unmount());
    root = createRoot(host);
    const drittesBrett: BrettStand = { ...STAND, id: "STIFT_B3", titel: "Drittes Brett" };
    await renderBoard(drittesBrett);
    expect(nurStiftBtn()).toBeNull();
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("aus");
    expect(werkzeug.wahl()).toBe("schieben");
  });

  it("hides the stylus bar on board switch or view return even after pen detection, without breaking pen/mouse distinction (Karte 3073)", async () => {
    await renderBoard();
    const nurStiftBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="brett-nur-stift"]');
    expect(nurStiftBtn()).toBeNull();

    // Draw with pen in default "schieben" mode: detects pen globally and shows stylus bar on this board.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 60, clientY: 60, pressure: 0.6 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 120, clientY: 60, pressure: 0.6 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 120, clientY: 60, pressure: 0 }));
    });
    expect(nurStiftBtn()).not.toBeNull();

    // Switch to another board: bar must disappear, while session pen detection stays active for zeigerWerkzeug.
    const zweitesBrett: BrettStand = { ...STAND, id: "STIFT_B2", titel: "Zweites Brett" };
    await renderBoard(zweitesBrett);
    expect(nurStiftBtn()).toBeNull();
    expect(werkzeug.wahl()).toBe("schieben");
    expect(handballenStand().stiftErkannt).toBe(true);

    // Returning to the same board after leaving the view (unmount -> remount) also starts without the bar.
    await act(async () => werkzeug.setze("stift"));
    await act(async () => nurStiftBtn()!.click());
    expect(nurStiftBtn()!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => root.unmount());
    root = createRoot(host);
    await renderBoard(zweitesBrett);
    expect(nurStiftBtn()).toBeNull();
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("aus");

    // A tool explicitly selected before initial mount must not be wiped by mounting.
    await act(async () => root.unmount());
    root = createRoot(host);
    werkzeug.setze("stift");
    await renderBoard(zweitesBrett);
    expect(werkzeug.wahl()).toBe("stift");
    expect(nurStiftBtn()).not.toBeNull();
  });

  it("portals the stylus bar into .wb-kopf-rechts inside .tutor-whiteboard so bottom-left stays free (Karte 3073)", async () => {
    const kachel = (
      <div className="tutor-whiteboard">
        <div className="wb-kopf">
          <div className="wb-kopf-rechts">
            <div className="wb-kopf-teil wb-kopf-ansicht" />
          </div>
        </div>
        <BrettFlaeche stand={STAND} aendern={aendern} />
      </div>
    );
    await act(async () => root.render(kachel));
    await act(async () => werkzeug.setze("stift"));

    const imKopf = host.querySelector(".wb-kopf-rechts .brett-stift-leiste");
    const unten = host.querySelector(".brett-unten .brett-stift-leiste");
    expect(imKopf).not.toBeNull();
    expect(imKopf!.querySelector('[data-testid="brett-nur-stift"]')).not.toBeNull();
    expect(unten).toBeNull();
  });

  it("distinguishes pen (draw) and mouse (select/move) automatically without manual tool switching", async () => {
    const kachel: BrettLiegend = { art: "text", id: "TEXT_1", text: "Notiz", wer: "ich", x: 3, y: 4 };
    await renderBoard({ ...STAND, elemente: [...STAND.elemente, kachel] });
    expect(werkzeug.wahl()).toBe("schieben");

    // 1. In default "schieben" mode, pen draws directly without switching toolbar tool.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 60, clientY: 60, pressure: 0.6 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 120, clientY: 60, pressure: 0.6 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 120, clientY: 60, pressure: 0 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect((aendern.mock.calls[0][0] as { art: string; element?: { art: string } }).art).toBe("brett_lege");
    expect((aendern.mock.calls[0][0] as { element?: { art: string } }).element?.art).toBe("strich");
    expect(werkzeug.wahl()).toBe("schieben");
    aendern.mockClear();

    // 2. Immediately afterwards, mouse selects a tile (and does not draw).
    const tile = host.querySelector<HTMLElement>('[data-id="TEXT_1"]')!;
    await act(async () => {
      tile.dispatchEvent(makePointer("pointerdown", { pointerType: "mouse", clientX: 40, clientY: 40 }));
      tile.dispatchEvent(makePointer("pointerup", { pointerType: "mouse", clientX: 40, clientY: 40 }));
    });
    expect(aendern).not.toHaveBeenCalled();
    expect(tile.hasAttribute("data-vorn")).toBe(true);

    // 3. Mouse drags the tile without switching tools.
    await act(async () => {
      tile.dispatchEvent(makePointer("pointerdown", { pointerType: "mouse", clientX: 40, clientY: 40 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "mouse", clientX: 140, clientY: 90 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "mouse", clientX: 140, clientY: 90 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect((aendern.mock.calls[0][0] as { art: string; id?: string }).art).toBe("brett_aendere");
    expect((aendern.mock.calls[0][0] as { id?: string }).id).toBe("TEXT_1");
    aendern.mockClear();

    // 4. Even if toolbar was switched to "stift", mouse automatically switches back to "schieben" once a pen is known.
    await act(async () => werkzeug.setze("stift"));
    await act(async () => {
      tile.dispatchEvent(makePointer("pointerdown", { pointerType: "mouse", clientX: 40, clientY: 40 }));
      tile.dispatchEvent(makePointer("pointerup", { pointerType: "mouse", clientX: 40, clientY: 40 }));
    });
    expect(aendern).not.toHaveBeenCalled();
    expect(werkzeug.wahl()).toBe("schieben");
    expect(tile.hasAttribute("data-vorn")).toBe(true);

    // 5. Pen still draws immediately afterwards without touching the toolbar.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 70, clientY: 80, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 130, clientY: 80, pressure: 0.5 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 130, clientY: 80, pressure: 0 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect((aendern.mock.calls[0][0] as { element?: { art: string } }).element?.art).toBe("strich");
    expect(werkzeug.wahl()).toBe("schieben");
    aendern.mockClear();

    // 6. When toolbar is on "radierer", pen erases instead of drawing.
    await act(async () => werkzeug.setze("radierer"));
    const [ax0, ay0] = worldToClient(150, 80);
    const [ax1, ay1] = worldToClient(150, 120);
    const efp = vi.spyOn(document, "elementFromPoint").mockReturnValue(raum());
    try {
      await act(async () => {
        raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: ax0, clientY: ay0 }));
        raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: ax1, clientY: ay1 }));
        raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: ax1, clientY: ay1 }));
      });
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "STRICH_A" });
    } finally {
      efp.mockRestore();
    }
  });

  it("keeps mouse drawing working in stift mode when no pen was detected", async () => {
    await renderBoard();
    await act(async () => werkzeug.setze("stift"));

    // Without pen detection or "Nur Stift", mouse can still draw when "stift" is explicitly selected.
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "mouse", clientX: 50, clientY: 50 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "mouse", clientX: 110, clientY: 50 }));
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "mouse", clientX: 110, clientY: 50 }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect((aendern.mock.calls[0][0] as { element?: { art: string } }).element?.art).toBe("strich");
  });

  it("does not draw with pen on read-only boards", async () => {
    await act(async () => root.render(<BrettFlaeche stand={STAND} />));
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 50, clientY: 50 }));
      raum().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 110, clientY: 50 }));
    });
    expect(host.querySelector(".brett-spur")).toBeNull();
    await act(async () => {
      raum().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 110, clientY: 50 }));
    });
    expect(host.querySelector(".brett-spur")).toBeNull();
  });
});
