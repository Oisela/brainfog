// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEIN_TON_NACH_MS, neuerPegelwaechter, PEGEL_MS } from "./pegel";
import { MikrofonPegel } from "./MikrofonPegel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the rule of the notice", () => {
  it("shows it only after three seconds without sound", () => {
    const pruefe = neuerPegelwaechter(0);
    expect(pruefe(0, 1000).keinTon).toBe(false);
    expect(pruefe(0, KEIN_TON_NACH_MS - 1).keinTon).toBe(false);
    expect(pruefe(0, KEIN_TON_NACH_MS).keinTon).toBe(true);
  });

  it("starts the wait again at every sign of life", () => {
    const pruefe = neuerPegelwaechter(0);
    expect(pruefe(0.3, 2900)).toEqual({ pegel: 0.3, keinTon: false });
    expect(pruefe(0, 5000).keinTon).toBe(false);
    expect(pruefe(0, 5900).keinTon).toBe(true);
  });

  it("never warns during a thinking pause once sound has arrived when nurBisErstenTon is set (#2001)", () => {
    const pruefe = neuerPegelwaechter(0, undefined, undefined, true);
    expect(pruefe(0.3, 1000)).toEqual({ pegel: 0.3, keinTon: false });
    expect(pruefe(0, 5000).keinTon).toBe(false);
    expect(pruefe(0, 60_000).keinTon).toBe(false);
  });

  it("never warns while silence is expected, e.g. while the tutor speaks (#2001)", () => {
    const pruefe = neuerPegelwaechter(0);
    expect(pruefe(0, 4000, true).keinTon).toBe(false);
    expect(pruefe(0, 4000 + KEIN_TON_NACH_MS - 1, false).keinTon).toBe(false);
    expect(pruefe(0, 4000 + KEIN_TON_NACH_MS, false).keinTon).toBe(true);
  });

  it("does not count a level at the noise floor as sound", () => {
    const pruefe = neuerPegelwaechter(0);
    expect(pruefe(0.005, 3000).keinTon).toBe(true);
  });
});

describe("the bar beside a recording", () => {
  let ort: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    ort = document.createElement("div");
    document.body.appendChild(ort);
  });
  afterEach(() => {
    vi.useRealTimers();
    ort.remove();
  });

  const meter = () => ort.querySelector('[data-testid="mikrofon-pegel"]');
  const wirf = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it("follows the level and says nothing while sound comes", async () => {
    const lies = vi.fn(async () => 0.5);
    const wurzel = createRoot(ort);
    act(() => wurzel.render(<MikrofonPegel lies={lies} />));
    await wirf(PEGEL_MS * 3);
    expect(meter()?.getAttribute("aria-valuenow")).toBe("50");
    await wirf(KEIN_TON_NACH_MS + 500);
    expect(ort.querySelector('[data-testid="kein-ton"]')).toBeNull();
    act(() => wurzel.unmount());
  });

  it("warns after about three seconds of silence and leads to the device choice", async () => {
    const lies = vi.fn(async () => 0);
    const wurzel = createRoot(ort);
    act(() => wurzel.render(<MikrofonPegel lies={lies} />));
    await wirf(KEIN_TON_NACH_MS - PEGEL_MS * 2);
    expect(ort.querySelector('[data-testid="kein-ton"]')).toBeNull();
    await wirf(PEGEL_MS * 4);
    const hinweis = ort.querySelector('[data-testid="kein-ton"]');
    expect(hinweis?.textContent).toContain("Mikrofon liefert keinen Ton");
    expect(hinweis?.querySelector("a")?.getAttribute("href")).toContain("tutor");
    act(() => wurzel.unmount());
  });

  it("shows nothing and reads nothing while no recording runs", async () => {
    const lies = vi.fn(async () => 0.5);
    const wurzel = createRoot(ort);
    act(() => wurzel.render(<MikrofonPegel aktiv={false} lies={lies} />));
    await wirf(1000);
    expect(meter()).toBeNull();
    expect(lies).not.toHaveBeenCalled();
    act(() => wurzel.unmount());
  });

  it("counts a failing read as silence", async () => {
    const lies = vi.fn(async () => {
      throw new Error("kein Ohr");
    });
    const wurzel = createRoot(ort);
    act(() => wurzel.render(<MikrofonPegel lies={lies} />));
    await wirf(KEIN_TON_NACH_MS + 500);
    expect(ort.querySelector('[data-testid="kein-ton"]')).not.toBeNull();
    act(() => wurzel.unmount());
  });
});
