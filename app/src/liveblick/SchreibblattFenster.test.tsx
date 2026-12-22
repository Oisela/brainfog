// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SchreibblattFenster } from "./SchreibblattFenster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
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
});
