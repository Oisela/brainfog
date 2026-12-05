import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gefuellt, Steckplatz } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { liveModus, merkeGespraechsweg } from "./live";
import "./leiste.platz";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => { }), Channel: class {
    } }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("the voice buttons in the tutor bar", () => {
    let root;
    let box;
    beforeEach(() => {
        box = document.createElement("div");
        document.body.append(box);
        root = createRoot(box);
        vi.spyOn(freiSteuerung, "zustand").mockReturnValue({
            ...freiSteuerung.zustand(),
            stand: { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false },
        });
    });
    afterEach(async () => {
        await act(() => liveModus.aus());
        act(() => root.unmount());
        box.remove();
        vi.restoreAllMocks();
    });
    const zeige = () => act(() => root.render(_jsxs("form", { children: [_jsx(Steckplatz, { platz: "links", ansicht: "tutor" }), _jsx(Steckplatz, { platz: "rechts", ansicht: "tutor" })] })));
    const knopf = (name) => [...box.querySelectorAll("button")].find((b) => name.test(b.title));
    it("puts live mode left and reading aloud right of the field, symbols only", () => {
        expect(gefuellt("links")).toBe(true);
        expect(gefuellt("rechts")).toBe(true);
        zeige();
        expect(box.querySelector('[data-testid="live-punkt"]')).toBeNull();
        expect([...box.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["", ""]);
        expect(knopf(/^Live-Modus/).getAttribute("aria-pressed")).toBe("false");
    });
    it("starts Gemini even when the chain has no brain configured", async () => {
        vi.spyOn(freiSteuerung, "zustand").mockReturnValue({ ...freiSteuerung.zustand(), stand: null });
        merkeGespraechsweg("gemini_live");
        try {
            zeige();
            await act(async () => knopf(/^Live-Modus/).click());
            expect(invoke).toHaveBeenCalledWith("gemini_live_start", expect.objectContaining({ turn: expect.anything() }));
        }
        finally {
            merkeGespraechsweg("kette");
        }
    });
    it("turns reading aloud on and off, and holds it on in the live mode", async () => {
        zeige();
        await act(async () => knopf(/^Vorlesen/).click());
        expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("true");
        await act(async () => knopf(/^Vorlesen/).click());
        expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("false");
        await act(async () => knopf(/^Live-Modus/).click());
        expect(invoke).toHaveBeenCalledWith("live_start", expect.anything());
        expect(knopf(/^Live-Modus/).getAttribute("aria-pressed")).toBe("true");
        // LI1: on, the button carries its pulsing dot; off, it is gone.
        expect(knopf(/^Live-Modus/).querySelector('[data-testid="live-punkt"]')).not.toBeNull();
        expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("true");
        expect(knopf(/^Vorlesen/).disabled).toBe(true);
    });
});
