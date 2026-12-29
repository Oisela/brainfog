// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { BrettElement } from "../../../../typen/BrettElement";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const webglMock = vi.hoisted(() => ({
  enabled: false,
  lastScene: null as unknown,
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class WebGLRendererMock {
    domElement!: HTMLCanvasElement;
    constructor(opts?: { canvas?: HTMLCanvasElement }) {
      if (!webglMock.enabled) {
        return new actual.WebGLRenderer(opts) as unknown as WebGLRendererMock;
      }
      this.domElement = opts?.canvas ?? document.createElement("canvas");
    }
    setPixelRatio() {}
    setSize() {}
    render(scene: unknown) {
      webglMock.lastScene = scene;
    }
    forceContextLoss() {}
    dispose() {}
  }
  return { ...actual, WebGLRenderer: WebGLRendererMock };
});

import * as THREE from "three";
import * as ausdruck from "./ausdruck";
import { dreidRechteck, DreidKachel } from "./DreiD";
import { dreidStelle, registriereDreid } from "./dreid-orte";
import { KARTEN } from "../karten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Dreid = Extract<BrettElement, { art: "dreid" }>;

describe("DreidKachel without WebGL", () => {
  it("renders title and sliders without crashing and updates slider value without invoking backend", () => {
    invokeMock.mockClear();
    const el: Dreid = {
      art: "dreid",
      id: "d-test",
      x: 0,
      y: 0,
      b: 40,
      h: 40,
      titel: "Feld $\\vec{E}$",
      feld: { x: "q*x", y: "q*y", z: "q*z", gitter: 3 },
      regler: [{ name: "q", von: -2, bis: 2, wert: 1, schritt: 0.5 }],
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const parentSpy = vi.fn();
    const root = createRoot(host);
    act(() =>
      root.render(
        <div onPointerDown={parentSpy}>
          <DreidKachel el={el} style={{ width: 400, height: 400 }} />
        </div>,
      ),
    );

    const kachel = host.querySelector<HTMLElement>('[data-id="d-test"]')!;
    expect(kachel).toBeTruthy();
    expect(kachel.textContent).toContain("Feld");
    expect(kachel.textContent).toContain("q");
    expect(kachel.textContent).toContain("1");

    const range = kachel.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(range).toBeTruthy();
    expect(range.value).toBe("1");

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(range, "2");
      range.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(kachel.querySelector(".brett-dreid-regler-wert")!.textContent).toBe("2");
    expect(invokeMock).not.toHaveBeenCalled();

    // Pointerdown stops propagation on scene and sliders, but not on the title (board drag).
    kachel.querySelector(".brett-dreid-szene")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    kachel.querySelector(".brett-dreid-regler")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(parentSpy).not.toHaveBeenCalled();
    kachel.querySelector(".brett-dreid-titel")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(parentSpy).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    host.remove();
  });

  it("shows expression errors below the scene without crashing", () => {
    const el: Dreid = {
      art: "dreid",
      id: "d-err",
      x: 0,
      y: 0,
      b: 40,
      h: 40,
      feld: { x: "unbekannt", y: "0", z: "0" },
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<DreidKachel el={el} style={{ width: 400, height: 400 }} />));
    expect(host.querySelector(".brett-dreid-fehler")?.textContent).toBeTruthy();
    act(() => root.unmount());
  });

  it("projects 3D points in camera view and returns null behind or outside", () => {
    const cam = new THREE.PerspectiveCamera(45, 2, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const box = new DOMRect(10, 20, 200, 100);

    const ort = dreidRechteck([0, 0, 0], cam, box);
    expect(ort).not.toBeNull();
    expect(ort!.left + ort!.width / 2).toBeCloseTo(110, 1);
    expect(ort!.top + ort!.height / 2).toBeCloseTo(70, 1);

    // Behind camera or outside viewport -> null.
    expect(dreidRechteck([0, 0, 20], cam, box)).toBeNull();
    expect(dreidRechteck([50, 0, 0], cam, box)).toBeNull();

    const frei = registriereDreid("d-reg", (p) => dreidRechteck(p, cam, box));
    expect(dreidStelle("d-reg", [0, 0, 0])).not.toBeNull();
    frei();
    expect(dreidStelle("d-reg", [0, 0, 0])).toBeNull();
  });
});

describe("3D tile on the board", () => {
  it("loads three.js only with the first 3D tile, a placeholder at its place until then (audit 0.6, finding 10)", async () => {
    const el: Dreid = { art: "dreid", id: "d-lazy", x: 0, y: 0, b: 40, h: 40, titel: "Kugel" };
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<KARTEN.dreid el={el} />));
    expect(host.querySelector('[data-id="d-lazy"]')!.textContent).toBe("3D-Modell wird geladen …");
    await act(() => vi.dynamicImportSettled());
    expect(host.querySelector(".brett-dreid-titel")!.textContent).toContain("Kugel");
    act(() => root.unmount());
  });
});

describe("DreidKachel WebGL performance", () => {
  it("reuses static scene and arrow geometries/materials across 20 slider ticks with gitter=7", () => {
    webglMock.enabled = true;
    webglMock.lastScene = null;
    const origIO = globalThis.IntersectionObserver;
    // Trigger immediate inView without a real viewport intersection.
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;

    const parseSpy = vi.spyOn(ausdruck, "parseAusdruck");
    const styleSpy = vi.spyOn(globalThis, "getComputedStyle");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      const el: Dreid = {
        art: "dreid",
        id: "d-perf",
        x: 0,
        y: 0,
        b: 40,
        h: 40,
        bereich: 3,
        koerper: [{ form: "kugel", ort: [0, 0, 0], mass: [1, 1, 1], farbe: "blau" }],
        pfeile: [{ von: [0, 0, 0], nach: [1, 0, 0], farbe: "rot", text: "E" }],
        feld: { x: "k*x + 0.1", y: "k*y - 0.1", z: "k*z + 0.2", gitter: 7 },
        regler: [{ name: "k", von: -2, bis: 2, wert: 1, schritt: 0.1 }],
      };

      act(() => root.render(<DreidKachel el={el} style={{ width: 400, height: 400 }} />));

      const scene = webglMock.lastScene as THREE.Scene | null;
      expect(scene).toBeInstanceOf(THREE.Scene);
      expect(styleSpy.mock.calls.length).toBeLessThanOrEqual(3);

      const collectGeosAndMats = (s: THREE.Scene) => {
        const geos = new Set<THREE.BufferGeometry>();
        const mats = new Set<THREE.Material>();
        const objects = new Set<THREE.Object3D>();
        s.traverse((obj) => {
          objects.add(obj);
          const m = obj as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
          if (m.geometry) geos.add(m.geometry);
          if (Array.isArray(m.material)) {
            for (const mat of m.material) mats.add(mat);
          } else if (m.material) {
            mats.add(m.material);
          }
        });
        return { geos, mats, objects };
      };

      const initial = collectGeosAndMats(scene!);
      // Shared field arrow geometries/materials keep total allocations far below 343 arrows.
      expect(initial.geos.size).toBeLessThan(20);
      expect(initial.mats.size).toBeLessThan(20);

      const disposeSpies = [
        ...[...initial.geos].map((g) => vi.spyOn(g, "dispose")),
        ...[...initial.mats].map((m) => vi.spyOn(m, "dispose")),
      ];

      const range = host.querySelector<HTMLInputElement>('input[type="range"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

      const feldGruppe = scene!.children[2] as THREE.Group;
      expect(feldGruppe.children.length).toBe(343);
      const ersterPfeil = feldGruppe.children[0]!;
      const startQuat = ersterPfeil.quaternion.clone();

      for (let i = 0; i < 20; i++) {
        styleSpy.mockClear();
        const k = (-2 + (i + 1) * 0.2).toFixed(1);
        act(() => {
          setter.call(range, k);
          range.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(styleSpy.mock.calls.length).toBeLessThanOrEqual(3);
      }

      // 3 expression parses total (x, y, z) across initial render + 20 ticks.
      expect(parseSpy).toHaveBeenCalledTimes(3);
      // Pooled arrow was updated in-place rather than replaced or left stale.
      expect(feldGruppe.children[0]).toBe(ersterPfeil);
      expect(ersterPfeil.quaternion.angleTo(startQuat)).toBeGreaterThan(0.01);

      const after = collectGeosAndMats(scene!);
      expect(after.geos.size).toBe(initial.geos.size);
      expect(after.mats.size).toBe(initial.mats.size);
      for (const g of initial.geos) expect(after.geos.has(g)).toBe(true);
      for (const m of initial.mats) expect(after.mats.has(m)).toBe(true);
      for (const spy of disposeSpies) expect(spy).not.toHaveBeenCalled();

      act(() => root.unmount());
      for (const spy of disposeSpies) expect(spy).toHaveBeenCalled();
    } finally {
      try {
        act(() => root.unmount());
      } catch {
        // already unmounted
      }
      host.remove();
      parseSpy.mockRestore();
      styleSpy.mockRestore();
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = origIO;
      webglMock.enabled = false;
      webglMock.lastScene = null;
    }
  });
});
