import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Varianten, VariantenLeiste } from "./Variante";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let wurzel = null;
function zeige(id) {
    const el = document.createElement("div");
    document.body.append(el);
    wurzel = createRoot(el);
    act(() => wurzel?.render(_jsxs(_Fragment, { children: [_jsx(VariantenLeiste, {}), _jsx("main", { children: _jsxs(Varianten, { id: id, namen: ["schmal", "hell", "mit Suche"], children: [_jsx("p", { children: "A" }), _jsx("p", { children: "B" }), _jsx("p", { children: "C" })] }) })] })));
    return el;
}
const knoepfe = (el) => [...el.querySelectorAll(".varianten-knopf")];
const inhalt = (el) => el.querySelector("main")?.textContent;
afterEach(() => {
    // Unmount, or the proposal of the last test stays registered in the switcher.
    act(() => wurzel?.unmount());
    vi.unstubAllEnvs();
    document.body.innerHTML = "";
});
describe("Varianten", () => {
    it("switches by click and by Alt+number, and marks the chosen one", () => {
        const el = zeige("klick");
        expect(inhalt(el)).toBe("A");
        expect(knoepfe(el).map((k) => k.title)).toEqual(["schmal", "hell", "mit Suche"]);
        act(() => knoepfe(el)[1].click());
        expect(inhalt(el)).toBe("B");
        expect(knoepfe(el).map((k) => k.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
        act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit3", altKey: true })));
        expect(inhalt(el)).toBe("C");
    });
    it("remembers the choice per id in localStorage", () => {
        localStorage.setItem("dev-variante:speicher", "2");
        const el = zeige("speicher");
        expect(inhalt(el)).toBe("C");
        act(() => knoepfe(el)[0].click());
        expect(inhalt(el)).toBe("A");
        expect(localStorage.getItem("dev-variante:speicher")).toBe("0");
    });
    it("shows only the first and no switcher outside the dev server", () => {
        localStorage.setItem("dev-variante:produktion", "1");
        vi.stubEnv("DEV", false);
        const el = zeige("produktion");
        expect(inhalt(el)).toBe("A");
        expect(knoepfe(el)).toEqual([]);
    });
});
