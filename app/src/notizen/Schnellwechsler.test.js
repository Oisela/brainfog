import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notizBestand } from "./bestand";
import { notizWechsler, Schnellwechsler } from "./Schnellwechsler";
const api = vi.hoisted(() => ({
    notizenListe: vi.fn(),
    faecherUebersicht: vi.fn(),
    notizSeiteAnlegen: vi.fn(),
}));
vi.mock("../api", () => api);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function zeile(id, titel, geaendert) {
    return { id, titel, pfad: `notizen/E4/${id}.md`, fach: null, themen: [], knoten: [], text: "", geaendert, gedanke: false, erstellt: null };
}
describe("Schnellwechsler", () => {
    let ziel;
    let root;
    const onOeffne = vi.fn();
    beforeEach(async () => {
        notizBestand.vonVorn();
        notizWechsler.schliesse();
        onOeffne.mockReset();
        api.notizSeiteAnlegen.mockReset();
        api.notizenListe.mockResolvedValue({
            notizen: [zeile("a", "Bloch-Theorem", "2026-11-01"), zeile("b", "Phononen", "2026-11-02")],
            papierkorb: [],
            kaputt: [],
            ordner: [],
            doppelte: [],
            fach_ordner: {},
        });
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
        await act(async () => root.render(_jsx(Schnellwechsler, { onOeffne: onOeffne })));
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        ziel.remove();
    });
    async function warte() {
        await act(async () => {
            for (let i = 0; i < 6; i++)
                await Promise.resolve();
        });
    }
    const feld = () => ziel.querySelector('[data-testid="wechsler-feld"]');
    const treffer = () => [...ziel.querySelectorAll('[data-testid="wechsler-treffer"]')].map((t) => t.querySelector(".wechsler-titel").textContent);
    async function tippe(text) {
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setter.call(feld(), text);
            feld().dispatchEvent(new Event("input", { bubbles: true }));
        });
    }
    async function taste(key, mods = {}) {
        await act(async () => feld().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })));
        await warte();
    }
    it("stays away until it is opened, then shows the last notes written", async () => {
        expect(ziel.querySelector('[data-testid="wechsler"]')).toBeNull();
        await act(async () => notizWechsler.oeffne());
        await warte();
        expect(ziel.querySelector('[role="dialog"]').getAttribute("aria-label")).toBe("Notiz öffnen");
        expect(treffer()).toEqual(["Phononen", "Bloch-Theorem"]);
    });
    it("finds a title despite a slip and opens it with Enter, in a new tab with Ctrl+Enter", async () => {
        await act(async () => notizWechsler.oeffne());
        await warte();
        await tippe("blcoh");
        expect(treffer()).toEqual(["Bloch-Theorem"]);
        await taste("Enter");
        expect(onOeffne).toHaveBeenCalledWith("a", false);
        expect(notizWechsler.offen()).toBe(false);
        await act(async () => notizWechsler.oeffne());
        await warte();
        await taste("ArrowDown");
        expect(feld().getAttribute("aria-activedescendant")).toMatch(/-1$/);
        await taste("Enter", { ctrlKey: true });
        expect(onOeffne).toHaveBeenLastCalledWith("a", true);
    });
    it("makes a new note of the name when nothing is called so", async () => {
        api.notizSeiteAnlegen.mockResolvedValue({ id: "N", titel: "Kalorimetrie" });
        await act(async () => notizWechsler.oeffne());
        await warte();
        await tippe("Kalorimetrie");
        expect(treffer()).toEqual([]);
        expect(ziel.querySelector('[data-testid="wechsler-neu"]').textContent).toContain("Kalorimetrie");
        await taste("Enter");
        expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Kalorimetrie", null, [], []);
        expect(onOeffne).toHaveBeenCalledWith("N", false);
    });
    it("closes with Esc and keeps the key from the rest of the app", async () => {
        await act(async () => notizWechsler.oeffne());
        await warte();
        const draussen = vi.fn((e) => e.defaultPrevented);
        window.addEventListener("keydown", draussen);
        await taste("Escape");
        window.removeEventListener("keydown", draussen);
        expect(ziel.querySelector('[data-testid="wechsler"]')).toBeNull();
        expect(draussen).not.toHaveBeenCalled();
    });
});
