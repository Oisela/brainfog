import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUF_MS, RING_MS, Start, WORT_MS } from "./Start";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("Start (start animation, 0.8.20 A1)", () => {
    let box;
    let root;
    const fertig = vi.fn();
    const bild = () => box.querySelector(".startbild");
    const vor = (ms) => act(async () => vi.advanceTimersByTime(ms));
    const zeige = (bereit) => act(async () => root.render(_jsx(Start, { bereit: bereit, onFertig: fertig })));
    beforeEach(() => {
        vi.useFakeTimers();
        fertig.mockClear();
        box = document.createElement("div");
        document.body.append(box);
        root = createRoot(box);
    });
    afterEach(() => {
        act(() => root.unmount());
        box.remove();
        vi.useRealTimers();
    });
    it("is decoration above the app: hidden from a screen reader, eight letters, the i without its dot", async () => {
        await zeige(false);
        expect(bild().getAttribute("aria-hidden")).toBe("true");
        const buchstaben = [...bild().querySelectorAll(".startbild-wort b > span")];
        expect(buchstaben.map((b) => b.textContent).join("")).toBe("Braınfog");
        expect(buchstaben.filter((b) => b.classList.contains("licht"))).toHaveLength(1);
        expect(bild().querySelectorAll(".startbild-nebel")).toHaveLength(6);
    });
    it("keeps the word standing while the app loads, and draws the ring only at the very end", async () => {
        await zeige(false);
        await vor(WORT_MS + 5000);
        expect(bild().classList.contains("oeffnet")).toBe(false);
        expect(fertig).not.toHaveBeenCalled();
        await zeige(true);
        expect(bild().classList.contains("oeffnet")).toBe(true);
        await vor(RING_MS + AUF_MS - 1);
        expect(fertig).not.toHaveBeenCalled();
        await vor(1);
        expect(fertig).toHaveBeenCalledTimes(1);
    });
    it("plays the word to its end even when the app is ready at once", async () => {
        await zeige(true);
        await vor(WORT_MS - 1);
        expect(bild().classList.contains("oeffnet")).toBe(false);
        await vor(1);
        expect(bild().classList.contains("oeffnet")).toBe(true);
        await vor(RING_MS + AUF_MS);
        expect(fertig).toHaveBeenCalledTimes(1);
    });
    it("is skipped by a click or any key", async () => {
        await zeige(false);
        await act(async () => bild().click());
        expect(fertig).toHaveBeenCalledTimes(1);
        await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })));
        expect(fertig).toHaveBeenCalledTimes(2);
    });
});
