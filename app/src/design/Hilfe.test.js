import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hilfe, hilfeLage } from "./Hilfe";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("hilfeLage", () => {
    const fenster = { breite: 400, hoehe: 300 };
    const text = { width: 200, height: 60 };
    it("stands below the marker, aligned with it", () => {
        expect(hilfeLage({ left: 40, top: 20, bottom: 40 }, text, fenster)).toEqual({ left: 40, top: 44 });
    });
    it("stays inside the window at the right edge", () => {
        expect(hilfeLage({ left: 380, top: 20, bottom: 40 }, text, fenster).left).toBe(192);
    });
    it("goes above the marker near the bottom edge", () => {
        expect(hilfeLage({ left: 40, top: 270, bottom: 290 }, text, fenster).top).toBe(206);
    });
});
describe("Hilfe", () => {
    let box;
    let root;
    const text = () => box.querySelector('[role="tooltip"]');
    const zeichen = () => box.querySelector(".hilfe-zeichen");
    const huelle = () => box.querySelector(".hilfe");
    const zeiger = (art, pointerType) => {
        const e = new MouseEvent(art, { bubbles: art === "pointerover" || art === "pointerout" });
        Object.defineProperty(e, "pointerType", { value: pointerType });
        return e;
    };
    beforeEach(async () => {
        vi.useFakeTimers();
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
        await act(async () => root.render(_jsxs(_Fragment, { children: [_jsx(Hilfe, { name: "Backup", text: "Sichert einmal am Tag.", children: _jsx("span", { children: "Backup" }) }), _jsx("button", { id: "daneben", children: "anderes" })] })));
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
        vi.useRealTimers();
    });
    it("keeps the text in the document and tied to the marker while closed", () => {
        expect(text().hidden).toBe(true);
        expect(text().textContent).toBe("Sichert einmal am Tag.");
        expect(zeichen().getAttribute("aria-describedby")).toBe(text().id);
        expect(zeichen().getAttribute("aria-label")).toBe("Erklärung zu „Backup“");
    });
    it("opens on a tap, which also works without hover, and closes on a tap elsewhere", async () => {
        await act(async () => zeichen().click());
        expect(text().hidden).toBe(false);
        await act(async () => document.getElementById("daneben").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
        expect(text().hidden).toBe(true);
    });
    it("opens with the pointer over the marked thing and closes after it left", async () => {
        await act(async () => {
            huelle().dispatchEvent(zeiger("pointerover", "mouse"));
            vi.advanceTimersByTime(500);
        });
        expect(text().hidden).toBe(false);
        await act(async () => {
            huelle().dispatchEvent(zeiger("pointerout", "mouse"));
            vi.advanceTimersByTime(500);
        });
        expect(text().hidden).toBe(true);
    });
    it("Esc closes the text and goes no further, so a lesson stays open", async () => {
        const dahinter = vi.fn();
        window.addEventListener("keydown", dahinter);
        await act(async () => zeichen().click());
        await act(async () => zeichen().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
        expect(text().hidden).toBe(true);
        expect(dahinter).not.toHaveBeenCalled();
        // Closed, Esc is not ours any more.
        await act(async () => zeichen().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
        expect(dahinter).toHaveBeenCalledTimes(1);
        window.removeEventListener("keydown", dahinter);
    });
});
