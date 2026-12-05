import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { gemerkteBreite, useZiehBreite } from "./ziehbreite";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const fireEvent = {
    keyDown: (el, o) => el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...o })),
    pointerDown: (el, o) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, ...o })),
    pointerMove: (el, o) => el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...o })),
    pointerUp: (el, o) => el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, ...o })),
    doubleClick: (el) => el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
};
const G = { key: "test.breite", standard: 50, min: 25, max: 75, schritt: 2, proPx: () => 10 };
function Griff() {
    const { griff } = useZiehBreite(G);
    return _jsx("div", { "data-testid": "griff", ...griff });
}
async function zeige() {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    await act(async () => root.render(_jsx(Griff, {})));
    return { griff: box.querySelector("[data-testid=griff]"), weg: () => act(async () => root.unmount()) };
}
afterEach(() => localStorage.clear());
describe("a width set by a handle", () => {
    it("reads the stored width within its limits, else the default", () => {
        expect(gemerkteBreite("60", G)).toBe(60);
        expect(gemerkteBreite("62.5", G)).toBe(62.5);
        expect(gemerkteBreite(null, G)).toBe(50);
        expect(gemerkteBreite("x", G)).toBe(50);
        expect(gemerkteBreite("24", G)).toBe(50);
        expect(gemerkteBreite("76", G)).toBe(50);
    });
    it("moves with the arrow keys up to its limits and keeps the width", async () => {
        localStorage.setItem(G.key, "73");
        const { griff, weg } = await zeige();
        expect(griff.getAttribute("role")).toBe("separator");
        expect(griff.getAttribute("aria-valuenow")).toBe("73");
        await act(async () => fireEvent.keyDown(griff, { key: "ArrowLeft" }));
        await act(async () => fireEvent.keyDown(griff, { key: "ArrowLeft" }));
        expect(griff.getAttribute("aria-valuenow")).toBe("75");
        expect(localStorage.getItem(G.key)).toBe("75");
        await act(async () => fireEvent.keyDown(griff, { key: "ArrowRight" }));
        expect(localStorage.getItem(G.key)).toBe("73");
        await weg();
    });
    it("follows the pointer, keeps the width on release, and a double click resets it", async () => {
        const { griff, weg } = await zeige();
        await act(async () => fireEvent.pointerDown(griff, { button: 0, clientX: 500, pointerId: 1 }));
        expect(document.documentElement.classList.contains("zieht")).toBe(true);
        // 100 px to the left at 10 px per unit: the right side grows by 10.
        await act(async () => fireEvent.pointerMove(griff, { clientX: 400, pointerId: 1 }));
        expect(griff.getAttribute("aria-valuenow")).toBe("60");
        // Far past the limit it stops at the minimum width of the left side.
        await act(async () => fireEvent.pointerMove(griff, { clientX: -1000, pointerId: 1 }));
        await act(async () => fireEvent.pointerUp(griff, { clientX: -1000, pointerId: 1 }));
        expect(griff.getAttribute("aria-valuenow")).toBe("75");
        expect(localStorage.getItem(G.key)).toBe("75");
        expect(document.documentElement.classList.contains("zieht")).toBe(false);
        await act(async () => fireEvent.doubleClick(griff));
        expect(griff.getAttribute("aria-valuenow")).toBe("50");
        expect(localStorage.getItem(G.key)).toBeNull();
        await weg();
    });
});
