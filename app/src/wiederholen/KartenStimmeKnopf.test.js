import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const zustand = vi.hoisted(() => ({
    z: { an: false, phase: "aus", frage: null, teil: null, hinweis: null, fehler: null, gemacht: 0 },
    hoerer: new Set(),
    schalte: vi.fn(),
}));
vi.mock("./kartenStimme", () => ({
    kartenStimme: {
        zustand: () => zustand.z,
        abonniere: (f) => {
            zustand.hoerer.add(f);
            return () => zustand.hoerer.delete(f);
        },
        schalte: zustand.schalte,
        vergissFehler: () => { },
    },
}));
import { KartenStimmeKnopf, KartenStimmeSymbol } from "./KartenStimmeKnopf";
const setze = (z) => act(() => {
    zustand.z = { ...zustand.z, ...z };
    zustand.hoerer.forEach((f) => f());
});
let wurzel = null;
let ort = null;
function zeige(el) {
    ort = document.createElement("div");
    document.body.appendChild(ort);
    wurzel = createRoot(ort);
    act(() => wurzel.render(el));
}
const knopf = (name) => [...document.querySelectorAll("button")].find((b) => typeof name === "string" ? b.getAttribute("aria-label") === name || b.textContent === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const text = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
afterEach(() => {
    act(() => wurzel?.unmount());
    ort?.remove();
    zustand.z = { an: false, phase: "aus", frage: null, teil: null, hinweis: null, fehler: null, gemacht: 0 };
    zustand.schalte.mockClear();
});
describe("the button of the round by voice", () => {
    it("starts the round on the page and says where it is", () => {
        zeige(_jsx(KartenStimmeKnopf, {}));
        act(() => knopf("Karten mit Stimme").click());
        expect(zustand.schalte).toHaveBeenCalledTimes(1);
        setze({ an: true, phase: "hoert", gemacht: 2 });
        expect(knopf("Karten mit Stimme beenden").getAttribute("aria-pressed")).toBe("true");
        expect(text("kartenstimme-phase")).toContain("2 bewertet");
    });
    it("shows the effect of a finished round", () => {
        zeige(_jsx(KartenStimmeKnopf, {}));
        setze({ hinweis: "3 Karten gemacht, sie halten jetzt 21 Tage." });
        expect(text("kartenstimme-hinweis")).toContain("21 Tage");
    });
    it("is a symbol with a name in the tutor's bar", () => {
        zeige(_jsx(KartenStimmeSymbol, {}));
        act(() => knopf(/Karten mit Stimme/).click());
        expect(zustand.schalte).toHaveBeenCalledTimes(1);
    });
});
