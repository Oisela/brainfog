import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leseKontext } from "../feedback/kontext";
import { Bau } from "./Bau";
vi.mock("./SeiteBau", () => ({ SeiteBau: () => _jsx("p", { children: "Inhalt Bau" }) }));
vi.mock("./SeiteNeuerungen", () => ({ SeiteNeuerungen: () => _jsx("p", { children: "Inhalt Neuerungen" }) }));
vi.mock("./SeiteIdeen", () => ({ SeiteIdeen: () => _jsx("p", { children: "Inhalt Ideen" }) }));
vi.mock("./SeiteFeedback", () => ({ SeiteFeedback: () => _jsx("p", { children: "Inhalt Feedback" }) }));
vi.mock("./SeiteEinblick", () => ({ SeiteEinblick: () => _jsx("p", { children: "Inhalt Einblick" }) }));
vi.mock("./SeiteFeatures", () => ({ SeiteFeatures: () => _jsx("p", { children: "Inhalt Features" }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("Bau", () => {
    let ziel;
    let root;
    beforeEach(() => {
        localStorage.clear();
        history.replaceState(null, "", "/");
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    it("opens on the page Stand and walks the pages with the arrows", async () => {
        await act(async () => root.render(_jsx(Bau, {})));
        const tabs = [...ziel.querySelectorAll('[role="tab"]')];
        expect(tabs.map((t) => t.textContent)).toEqual(["Stand", "Neuerungen", "Ideen", "Feedback", "Einblick", "Features"]);
        expect(ziel.querySelector('[role="tabpanel"]').textContent).toContain("Inhalt Bau");
        const liste = ziel.querySelector('[role="tablist"]');
        await act(async () => liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
        expect(ziel.querySelector('[role="tabpanel"]').textContent).toContain("Inhalt Neuerungen");
        await act(async () => tabs[3].click());
        expect(ziel.querySelector('[role="tabpanel"]').textContent).toContain("Inhalt Feedback");
        expect(location.hash).toBe("#bau/feedback");
        expect(leseKontext().ansicht).toBe("bau/feedback");
    });
    it("opens the page of an old settings address and shows the new address", async () => {
        history.replaceState(null, "", "/#einstellungen/einblick");
        await act(async () => root.render(_jsx(Bau, {})));
        expect(ziel.querySelector('[role="tabpanel"]').textContent).toContain("Inhalt Einblick");
        expect(location.hash).toBe("#bau/einblick");
        act(() => root.unmount());
        root = createRoot(ziel);
        expect(location.hash).toBe("");
    });
});
