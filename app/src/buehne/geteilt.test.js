// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { GETEILT_AB, istGeteilt, useGeteilt } from "./geteilt";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
/** Mounts the hook; `jetzt` holds what it gave last. */
function haenge() {
    const jetzt = { current: [false, () => { }] };
    function Probe() {
        jetzt.current = useGeteilt();
        return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    return { result: jetzt, unmount: () => act(() => root.unmount()) };
}
function breite(px) {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: px });
    window.dispatchEvent(new Event("resize"));
}
describe("geteilt", () => {
    beforeEach(() => localStorage.clear());
    it("follows the window width until he chooses, then keeps his choice", () => {
        expect(istGeteilt(null, 1920)).toBe(true);
        expect(istGeteilt(null, GETEILT_AB)).toBe(true);
        expect(istGeteilt(null, 1280)).toBe(false);
        expect(istGeteilt("aus", 1920)).toBe(false);
        expect(istGeteilt("an", 1280)).toBe(true);
        expect(istGeteilt("kaputt", 1280)).toBe(false);
    });
    it("follows a resize and keeps the switch across a restart", () => {
        breite(1920);
        const { result, unmount } = haenge();
        expect(result.current[0]).toBe(true);
        act(() => breite(1280));
        expect(result.current[0]).toBe(false);
        act(() => result.current[1](true));
        expect(result.current[0]).toBe(true);
        unmount();
        const neu = haenge();
        expect(neu.result.current[0]).toBe(true);
        act(() => neu.result.current[1](false));
        act(() => breite(1920));
        expect(neu.result.current[0]).toBe(false);
    });
});
