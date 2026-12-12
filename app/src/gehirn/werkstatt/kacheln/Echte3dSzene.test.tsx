// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const glSpies = vi.hoisted(() => ({
  opts: [] as Record<string, unknown>[],
  forceContextLoss: vi.fn(),
  dispose: vi.fn(),
  render: vi.fn(),
  failWebgl: false,
}));

vi.mock("three", async (orig) => {
  const actual = await orig<typeof import("three")>();
  class MockWebGLRenderer {
    domElement = document.createElement("canvas");
    constructor(opts: Record<string, unknown> = {}) {
      if (glSpies.failWebgl) throw new Error("WebGL unavailable");
      glSpies.opts.push(opts);
    }
    setPixelRatio() {}
    setSize() {}
    render = glSpies.render;
    forceContextLoss = glSpies.forceContextLoss;
    dispose = glSpies.dispose;
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

vi.mock("three/examples/jsm/controls/OrbitControls.js", () => ({
  OrbitControls: class {
    enableDamping = false;
    enablePan = false;
    minDistance = 1;
    maxDistance = 10;
    addEventListener() {}
    removeEventListener() {}
    dispose() {}
  },
}));

import { EchteBloch3dBuehne, EchteGauss3dBuehne } from "./Echte3dSzene";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Echte3dSzene", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    glSpies.opts.length = 0;
    glSpies.forceContextLoss.mockReset();
    glSpies.dispose.mockReset();
    glSpies.render.mockReset();
    glSpies.failWebgl = false;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("enables preserveDrawingBuffer and releases WebGL contexts on unmount for Bloch and Gauss 3D scenes", async () => {
    await act(async () => {
      root.render(<EchteBloch3dBuehne thetaDeg={56} phiDeg={40} modus="bloch" />);
    });
    expect(glSpies.opts[0]?.preserveDrawingBuffer).toBe(true);
    expect(glSpies.render).toHaveBeenCalled();

    await act(async () => {
      root.render(<EchteGauss3dBuehne radius={1.2} laenge={1.6} />);
    });
    expect(glSpies.forceContextLoss).toHaveBeenCalledTimes(1);
    expect(glSpies.dispose).toHaveBeenCalledTimes(1);
    expect(glSpies.opts[1]?.preserveDrawingBuffer).toBe(true);

    await act(async () => {
      root.unmount();
    });
    root = createRoot(host);
    expect(glSpies.forceContextLoss).toHaveBeenCalledTimes(2);
    expect(glSpies.dispose).toHaveBeenCalledTimes(2);
  });

  it("keeps all 3D labels inside the canvas, clear of the HUD hint, and free of pairwise overlap", async () => {
    const pruefeSzene = (w: number, h: number) => {
      const tags = Array.from(host.querySelectorAll<HTMLSpanElement>(".cw-3d-proj-tag"));
      expect(tags.length).toBeGreaterThanOrEqual(5);
      // Matches .cw-3d-hud-tip (top: 6px; right: 8px; ~108x20px) in cortex-werkstatt.css.
      const hud = { left: w - 116, top: 6, right: w - 8, bottom: 26 };
      const boxen = tags.map((el) => {
        const cx = Number.parseFloat(el.style.left);
        const cy = Number.parseFloat(el.style.top);
        const bw = Math.max(40, (el.textContent?.length ?? 4) * 6.8 + 12);
        const bh = 18;
        return {
          text: el.textContent ?? "",
          left: cx - bw / 2,
          right: cx + bw / 2,
          top: cy - bh / 2,
          bottom: cy + bh / 2,
        };
      });
      const schneidet = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

      for (const b of boxen) {
        expect(b.left, `${b.text} clipped left`).toBeGreaterThanOrEqual(0);
        expect(b.right, `${b.text} clipped right`).toBeLessThanOrEqual(w);
        expect(b.top, `${b.text} clipped top`).toBeGreaterThanOrEqual(0);
        expect(b.bottom, `${b.text} clipped bottom`).toBeLessThanOrEqual(h);
        expect(schneidet(b, hud), `${b.text} overlaps HUD`).toBe(false);
      }
      for (let i = 0; i < boxen.length; i++) {
        for (let j = i + 1; j < boxen.length; j++) {
          expect(schneidet(boxen[i], boxen[j]), `${boxen[i].text} overlaps ${boxen[j].text}`).toBe(false);
        }
      }
    };

    for (const [w, h] of [
      [220, 225],
      [260, 225],
    ] as const) {
      await act(async () => {
        root.render(<EchteBloch3dBuehne thetaDeg={56} phiDeg={40} modus="bloch" />);
      });
      const buehneBloch = host.querySelector<HTMLDivElement>(".cw-3d-buehne")!;
      Object.defineProperty(buehneBloch, "clientWidth", { value: w, configurable: true });
      Object.defineProperty(buehneBloch, "clientHeight", { value: h, configurable: true });
      await act(async () => {
        root.render(<EchteBloch3dBuehne thetaDeg={58} phiDeg={40} modus="bloch" />);
      });
      pruefeSzene(w, h);

      for (const radius of [0.5, 1.1, 2.0]) {
        await act(async () => {
          root.render(<EchteGauss3dBuehne radius={radius} laenge={1.6} />);
        });
        const buehneGauss = host.querySelector<HTMLDivElement>(".cw-3d-buehne")!;
        Object.defineProperty(buehneGauss, "clientWidth", { value: w, configurable: true });
        Object.defineProperty(buehneGauss, "clientHeight", { value: h, configurable: true });
        await act(async () => {
          root.render(<EchteGauss3dBuehne radius={radius + 0.01} laenge={1.6} />);
        });
        pruefeSzene(w, h);
      }
    }
  });

  it("renders real 2D SVG axes and vectors when WebGL is unavailable (software rendering / Xvfb)", async () => {
    glSpies.failWebgl = true;
    await act(async () => {
      root.render(<EchteGauss3dBuehne radius={1.2} laenge={1.6} />);
    });
    const gaussSvg = host.querySelector<SVGSVGElement>("svg.cw-3d-canvas");
    expect(gaussSvg).toBeTruthy();
    expect(gaussSvg!.getAttribute("viewBox")).toBe("0 0 260 225");
    expect(gaussSvg!.querySelectorAll("line, ellipse, path").length).toBeGreaterThanOrEqual(8);
    expect(gaussSvg!.textContent).toContain("+λ");
    expect(gaussSvg!.textContent).toContain("E⃗");

    await act(async () => {
      root.render(<EchteBloch3dBuehne thetaDeg={60} phiDeg={45} modus="bloch" />);
    });
    const blochSvg = host.querySelector<SVGSVGElement>("svg.cw-3d-canvas");
    expect(blochSvg).toBeTruthy();
    expect(blochSvg!.getAttribute("viewBox")).toBe("0 0 260 225");
    expect(blochSvg!.querySelectorAll("line, circle, ellipse, path").length).toBeGreaterThanOrEqual(6);
    expect(blochSvg!.textContent).toContain("|0⟩");
    expect(blochSvg!.textContent).toContain("|ψ⟩");
  });
});
