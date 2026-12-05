import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args) => invokeMock(...args) }));
import * as THREE from "three";
import { dreidRechteck, DreidKachel } from "./DreiD";
import { dreidStelle, registriereDreid } from "./dreid-orte";
import { KARTEN } from "../karten";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("DreidKachel without WebGL", () => {
    it("renders title and sliders without crashing and updates slider value without invoking backend", () => {
        invokeMock.mockClear();
        const el = {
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
        act(() => root.render(_jsx("div", { onPointerDown: parentSpy, children: _jsx(DreidKachel, { el: el, style: { width: 400, height: 400 } }) })));
        const kachel = host.querySelector('[data-id="d-test"]');
        expect(kachel).toBeTruthy();
        expect(kachel.textContent).toContain("Feld");
        expect(kachel.textContent).toContain("q");
        expect(kachel.textContent).toContain("1");
        const range = kachel.querySelector('input[type="range"]');
        expect(range).toBeTruthy();
        expect(range.value).toBe("1");
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setter.call(range, "2");
            range.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(kachel.querySelector(".brett-dreid-regler-wert").textContent).toBe("2");
        expect(invokeMock).not.toHaveBeenCalled();
        // Pointerdown stops propagation on scene and sliders, but not on the title (board drag).
        kachel.querySelector(".brett-dreid-szene").dispatchEvent(new Event("pointerdown", { bubbles: true }));
        kachel.querySelector(".brett-dreid-regler").dispatchEvent(new Event("pointerdown", { bubbles: true }));
        expect(parentSpy).not.toHaveBeenCalled();
        kachel.querySelector(".brett-dreid-titel").dispatchEvent(new Event("pointerdown", { bubbles: true }));
        expect(parentSpy).toHaveBeenCalledTimes(1);
        act(() => root.unmount());
        host.remove();
    });
    it("shows expression errors below the scene without crashing", () => {
        const el = {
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
        act(() => root.render(_jsx(DreidKachel, { el: el, style: { width: 400, height: 400 } })));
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
        expect(ort.left + ort.width / 2).toBeCloseTo(110, 1);
        expect(ort.top + ort.height / 2).toBeCloseTo(70, 1);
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
        const el = { art: "dreid", id: "d-lazy", x: 0, y: 0, b: 40, h: 40, titel: "Kugel" };
        const host = document.createElement("div");
        const root = createRoot(host);
        act(() => root.render(_jsx(KARTEN.dreid, { el: el })));
        expect(host.querySelector('[data-id="d-lazy"]').textContent).toBe("3D-Modell wird geladen …");
        await act(() => vi.dynamicImportSettled());
        expect(host.querySelector(".brett-dreid-titel").textContent).toContain("Kugel");
        act(() => root.unmount());
    });
});
