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
import { werkzeug } from "../werkzeug";
import { NUR_STIFT_KEY, leereHandballenFuerTest } from "./eingabe";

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
});
