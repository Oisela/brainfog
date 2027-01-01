// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest, pressureWidth } from "../brett/stift/eingabe";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { SchreibblattFenster } from "./SchreibblattFenster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  leereHandballenFuerTest();
  setzeAppSprache("de");
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  leereHandballenFuerTest();
  setzeAppSprache("de");
});

const knopf = (name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name,
  )!;

function strich(flaeche: HTMLCanvasElement) {
  const ev = (typ: string, x: number) =>
    flaeche.dispatchEvent(new PointerEvent(typ, { bubbles: true, clientX: x, clientY: x, pointerId: 1 }));
  ev("pointerdown", 10);
  ev("pointermove", 20);
  ev("pointerup", 30);
}

describe("SchreibblattFenster", () => {
  it("draws, hands each stroke over as a frame, undoes and starts a new page", async () => {
    const frame = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
    const flaeche = el.querySelector("canvas")!;
    expect(knopf("Rückgängig").disabled).toBe(true);

    await act(async () => strich(flaeche));
    expect(frame).toHaveBeenCalledTimes(1);
    expect(typeof frame.mock.calls[0][0]).toBe("string");
    expect(knopf("Rückgängig").disabled).toBe(false);

    await act(async () => knopf("Rückgängig").click());
    expect(knopf("Rückgängig").disabled).toBe(true);
    expect(frame).toHaveBeenCalledTimes(2);

    await act(async () => strich(flaeche));
    await act(async () => knopf("Neue Seite").click());
    expect(knopf("Rückgängig").disabled).toBe(true);
  });

  it("offers paper, four colours, eraser and export", async () => {
    const exportieren = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={() => {}} onExport={exportieren} />));
    for (const name of ["Blanko", "Karo", "Liniert"]) expect(knopf(name)).toBeTruthy();
    await act(async () => knopf("Karo").click());
    expect(knopf("Karo").getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelector(".schreibblatt-papier")?.getAttribute("data-papier")).toBe("karo");
    expect(el.querySelectorAll(".schreibblatt-farben button")).toHaveLength(4);
    await act(async () => knopf("Radierer").click());
    expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf("Stift").click());
    expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("false");
    await act(async () => knopf("Als Bild speichern").click());
    expect(exportieren).toHaveBeenCalledWith(expect.any(String));
  });

  it("hands over a white page with light ink even in the dark theme", async () => {
    const aufrufe: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : () => aufrufe.push(String(k))),
      set: (t, k, v) => {
        t[k as string] = v;
        if (k === "fillStyle" || k === "strokeStyle") aufrufe.push(`${String(k)}=${v}`);
        return true;
      },
    });
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    try {
      document.documentElement.style.setProperty("--sheet", "#1e2123");
      document.documentElement.style.setProperty("--ink", "#e6e8ea");
      const frame = vi.fn();
      await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
      aufrufe.length = 0;
      await act(async () => strich(el.querySelector("canvas")!));
      expect(frame).toHaveBeenCalledTimes(1);
      expect(aufrufe).toContain("fillStyle=#ffffff");
      expect(aufrufe).toContain("strokeStyle=#1a1d23");
      expect(aufrufe).not.toContain("fillStyle=#1e2123");
    } finally {
      spy.mockRestore();
      vi.restoreAllMocks();
      document.documentElement.style.removeProperty("--sheet");
      document.documentElement.style.removeProperty("--ink");
    }
  });

  it("drops a cancelled stroke instead of continuing it", async () => {
    const frame = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
    const flaeche = el.querySelector("canvas")!;
    const ev = (typ: string, x: number) =>
      flaeche.dispatchEvent(new PointerEvent(typ, { bubbles: true, clientX: x, clientY: x, pointerId: 1 }));
    await act(async () => {
      ev("pointerdown", 10);
      ev("pointercancel", 10);
      ev("pointermove", 20);
      ev("pointerup", 30);
    });
    expect(frame).not.toHaveBeenCalled();
    expect(knopf("Rückgängig").disabled).toBe(true);
  });

  it("releases temporary offscreen canvases after exporting a frame", async () => {
    const erzeugte: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, "createElement").mockImplementation(((tag: string, opt?: ElementCreationOptions) => {
      const c = origCreate(tag, opt);
      if (tag === "canvas") erzeugte.push(c as HTMLCanvasElement);
      return c;
    }) as typeof document.createElement);
    try {
      const frame = vi.fn();
      await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
      const flaeche = el.querySelector("canvas")!;
      erzeugte.length = 0;
      await act(async () => strich(flaeche));
      expect(frame).toHaveBeenCalledTimes(1);
      expect(erzeugte.length).toBeGreaterThanOrEqual(2);
      for (const c of erzeugte) {
        expect(c.width).toBe(0);
        expect(c.height).toBe(0);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("ignores touch input when 'Nur Stift' is toggled or after stylus detection (DE + EN)", async () => {
    const frame = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
    const flaeche = el.querySelector("canvas")!;
    expect(flaeche.style.touchAction).toBe("none");

    const nurStift = knopf("Nur Stift");
    expect(nurStift).toBeTruthy();
    expect(nurStift.getAttribute("aria-pressed")).toBe("false");

    await act(async () => nurStift.click());
    expect(nurStift.getAttribute("aria-pressed")).toBe("true");

    const zeigerStrich = (pointerType: string, pointerId = 1) => {
      for (const [typ, x] of [
        ["pointerdown", 10],
        ["pointermove", 20],
        ["pointerup", 30],
      ] as const) {
        flaeche.dispatchEvent(
          new PointerEvent(typ, { bubbles: true, clientX: x, clientY: x, pointerId, pointerType }),
        );
      }
    };

    await act(async () => zeigerStrich("touch", 2));
    expect(frame).not.toHaveBeenCalled();

    await act(async () => zeigerStrich("pen", 3));
    expect(frame).toHaveBeenCalledTimes(1);

    // Turning off manual toggle keeps automatic palm rejection active after pen detection.
    await act(async () => nurStift.click());
    expect(nurStift.getAttribute("aria-pressed")).toBe("false");
    await act(async () => zeigerStrich("touch", 4));
    expect(frame).toHaveBeenCalledTimes(1);

    await act(async () => setzeAppSprache("en"));
    const stylusOnly = knopf("Stylus only");
    expect(stylusOnly).toBeTruthy();
    expect(stylusOnly.title).toContain("Palm rejection");
  });

  it("drops an in-progress touch stroke when a stylus lands (palm before pen)", async () => {
    const frame = vi.fn();
    await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
    const flaeche = el.querySelector("canvas")!;

    await act(async () => {
      flaeche.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5, pointerId: 1, pointerType: "touch" }),
      );
      flaeche.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 8, clientY: 8, pointerId: 1, pointerType: "touch" }),
      );
      flaeche.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, pointerId: 2, pointerType: "pen" }),
      );
      flaeche.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 20, clientY: 20, pointerId: 2, pointerType: "pen", buttons: 1 }),
      );
      flaeche.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: 20, clientY: 20, pointerId: 2, pointerType: "pen" }),
      );
      flaeche.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: 8, clientY: 8, pointerId: 1, pointerType: "touch" }),
      );
    });
    expect(frame).toHaveBeenCalledTimes(1);
  });

  it("uses getCoalescedEvents for smooth stylus strokes", async () => {
    const linien: [number, number][] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => {
        if (k === "lineTo") return (x: number, y: number) => linien.push([x, y]);
        return k in t ? t[k as string] : () => {};
      },
      set: (t, k, v) => {
        t[k as string] = v;
        return true;
      },
    });
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    try {
      const frame = vi.fn();
      await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
      const flaeche = el.querySelector("canvas")!;
      linien.length = 0;

      const move = new PointerEvent("pointermove", {
        bubbles: true,
        clientX: 25,
        clientY: 25,
        pointerId: 1,
        pointerType: "pen",
        buttons: 1,
      });
      Object.defineProperty(move, "getCoalescedEvents", {
        value: () => [
          { clientX: 15, clientY: 15, pressure: 0.5, pointerType: "pen" },
          { clientX: 25, clientY: 25, pressure: 0.5, pointerType: "pen" },
        ],
      });

      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1, pointerType: "pen" }),
        );
        flaeche.dispatchEvent(move);
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", { bubbles: true, clientX: 25, clientY: 25, pointerId: 1, pointerType: "pen" }),
        );
      });

      expect(frame).toHaveBeenCalledTimes(1);
      expect(linien).toContainEqual([15, 15]);
      expect(linien).toContainEqual([25, 25]);
    } finally {
      spy.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it("scales stroke width with stylus pressure while keeping mouse width fixed", async () => {
    const breiten: number[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : () => {}),
      set: (t, k, v) => {
        t[k as string] = v;
        if (k === "lineWidth" && typeof v === "number") breiten.push(v);
        return true;
      },
    });
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    try {
      const frame = vi.fn();
      await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
      const flaeche = el.querySelector("canvas")!;

      breiten.length = 0;
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: 10,
            clientY: 10,
            pointerId: 1,
            pointerType: "mouse",
            pressure: 0.9,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 20,
            clientY: 20,
            pointerId: 1,
            pointerType: "mouse",
            pressure: 0.9,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", { bubbles: true, clientX: 20, clientY: 20, pointerId: 1, pointerType: "mouse" }),
        );
      });
      expect(breiten.length).toBeGreaterThan(0);
      expect(breiten.every((w) => w === 3)).toBe(true);

      breiten.length = 0;
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: 10,
            clientY: 10,
            pointerId: 2,
            pointerType: "pen",
            pressure: 0.1,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 15,
            clientY: 15,
            pointerId: 2,
            pointerType: "pen",
            pressure: 0.1,
            buttons: 1,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 25,
            clientY: 25,
            pointerId: 2,
            pointerType: "pen",
            pressure: 0.9,
            buttons: 1,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 35,
            clientY: 35,
            pointerId: 2,
            pointerType: "pen",
            pressure: 0.9,
            buttons: 1,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", { bubbles: true, clientX: 35, clientY: 35, pointerId: 2, pointerType: "pen" }),
        );
      });
      expect(breiten).toContain(pressureWidth(0.1, "pen", 3));
      expect(breiten).toContain(pressureWidth(0.9, "pen", 3));
    } finally {
      spy.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it("erases temporarily with Windows Ink stylus eraser without switching the selected tool", async () => {
    const ops: string[] = [];
    const breiten: number[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : () => {}),
      set: (t, k, v) => {
        t[k as string] = v;
        if (k === "globalCompositeOperation" && typeof v === "string") ops.push(v);
        if (k === "lineWidth" && typeof v === "number") breiten.push(v);
        return true;
      },
    });
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    try {
      const frame = vi.fn();
      await act(async () => root.render(<SchreibblattFenster onFrame={frame} />));
      const flaeche = el.querySelector("canvas")!;
      expect(knopf("Stift").getAttribute("aria-pressed")).toBe("true");
      expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("false");

      // Tail eraser (button 5 / buttons 32)
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: 10,
            clientY: 10,
            pointerId: 1,
            pointerType: "pen",
            button: 5,
            buttons: 32,
          }),
        );
      });
      expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("true");
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 20,
            clientY: 20,
            pointerId: 1,
            pointerType: "pen",
            buttons: 32,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            clientX: 20,
            clientY: 20,
            pointerId: 1,
            pointerType: "pen",
            button: 5,
            buttons: 0,
          }),
        );
      });
      expect(frame).toHaveBeenCalledTimes(1);
      expect(ops).toContain("destination-out");
      expect(breiten).toContain(24);
      expect(knopf("Stift").getAttribute("aria-pressed")).toBe("true");
      expect(knopf("Radierer").getAttribute("aria-pressed")).toBe("false");

      // Pen barrel/side button (button 2 / buttons 2)
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: 15,
            clientY: 15,
            pointerId: 2,
            pointerType: "pen",
            button: 2,
            buttons: 2,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            clientX: 15,
            clientY: 15,
            pointerId: 2,
            pointerType: "pen",
            button: 2,
            buttons: 0,
          }),
        );
      });
      expect(frame).toHaveBeenCalledTimes(2);
      expect(knopf("Stift").getAttribute("aria-pressed")).toBe("true");

      // Mouse right-click must NOT erase or draw.
      await act(async () => {
        flaeche.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: 15,
            clientY: 15,
            pointerId: 3,
            pointerType: "mouse",
            button: 2,
            buttons: 2,
          }),
        );
        flaeche.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            clientX: 15,
            clientY: 15,
            pointerId: 3,
            pointerType: "mouse",
            button: 2,
            buttons: 0,
          }),
        );
      });
      expect(frame).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
      vi.restoreAllMocks();
    }
  });
});
