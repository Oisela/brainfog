// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const glSpies = vi.hoisted(() => ({
  opts: [] as Record<string, unknown>[],
  forceContextLoss: vi.fn(),
  dispose: vi.fn(),
  render: vi.fn(),
}));

vi.mock("three", async (orig) => {
  const actual = await orig<typeof import("three")>();
  class MockWebGLRenderer {
    domElement = document.createElement("canvas");
    constructor(opts: Record<string, unknown> = {}) {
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
});
