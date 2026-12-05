import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { kartenGrenzenSetzen, pomodoroSetzen } from "./befehle";
import { KartenGrenzenEinstellung, PausenEinstellung } from "./SeiteLernen";
vi.mock("./befehle", async (original) => ({
    ...(await original()),
    kartenGrenzenLesen: vi.fn(async () => ({ minuten: 20, neue: 15, mc_richtig: 2 })),
    kartenGrenzenSetzen: vi.fn(async () => undefined),
    pomodoroLesen: vi.fn(async () => ({ an: true, arbeit_min: 25, pause_min: 5 })),
    pomodoroSetzen: vi.fn(async () => undefined),
}));
async function tippe(feld, text) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
        feld.focus();
        feld.blur();
    });
}
describe("Karten-Grenzen", () => {
    it("sets how many right answers lead out of multiple choice", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(KartenGrenzenEinstellung, {})));
        const feld = wurzel.querySelector("#karten-mc-richtig");
        expect(feld.value).toBe("2");
        await tippe(feld, "3");
        expect(kartenGrenzenSetzen).toHaveBeenCalledWith({ minuten: 20, neue: 15, mc_richtig: 3 });
        vi.mocked(kartenGrenzenSetzen).mockClear();
        await tippe(feld, "0");
        expect(kartenGrenzenSetzen).not.toHaveBeenCalled();
        expect(wurzel.textContent).toContain("mindestens 1 richtige Antwort");
        await act(async () => root.unmount());
        wurzel.remove();
    });
    it("refuses an empty field and still allows a typed 0 for new cards", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(KartenGrenzenEinstellung, {})));
        const feld = wurzel.querySelector("#karten-neue");
        vi.mocked(kartenGrenzenSetzen).mockClear();
        for (const leer of ["", "  "]) {
            await tippe(feld, leer);
            expect(kartenGrenzenSetzen).not.toHaveBeenCalled();
            expect(wurzel.textContent).toContain("Bitte ganze Zahlen eintragen");
        }
        await tippe(feld, "0");
        expect(kartenGrenzenSetzen).toHaveBeenCalledWith({ minuten: 20, neue: 0, mc_richtig: 2 });
        await act(async () => root.unmount());
        wurzel.remove();
    });
});
describe("Pausen-Einstellung", () => {
    it("switches breaks on and off and preserves the work phase", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(PausenEinstellung, {})));
        const schalter = wurzel.querySelector('button[role="switch"]');
        expect(schalter).not.toBeNull();
        expect(schalter.getAttribute("aria-checked")).toBe("true");
        const arbeitFeld = wurzel.querySelector("#pomodoro-arbeit");
        const pauseFeld = wurzel.querySelector("#pomodoro-pause");
        expect(arbeitFeld.value).toBe("25");
        expect(pauseFeld.value).toBe("5");
        // Click switch to turn off: work time is preserved
        await act(async () => schalter.click());
        expect(pomodoroSetzen).toHaveBeenCalledWith({ an: false, arbeit_min: 25, pause_min: 5 });
        expect(schalter.getAttribute("aria-checked")).toBe("false");
        expect(arbeitFeld.value).toBe("25");
        // Edit work phase while off
        vi.mocked(pomodoroSetzen).mockClear();
        await tippe(arbeitFeld, "45");
        expect(pomodoroSetzen).toHaveBeenCalledWith({ an: false, arbeit_min: 45, pause_min: 5 });
        // Click switch to turn back on: keeps the edited work time
        vi.mocked(pomodoroSetzen).mockClear();
        await act(async () => schalter.click());
        expect(pomodoroSetzen).toHaveBeenCalledWith({ an: true, arbeit_min: 45, pause_min: 5 });
        // Rejects 0 or out of range
        vi.mocked(pomodoroSetzen).mockClear();
        await tippe(arbeitFeld, "0");
        expect(pomodoroSetzen).not.toHaveBeenCalled();
        expect(wurzel.textContent).toContain("Arbeit 1 bis 240");
        await act(async () => root.unmount());
        wurzel.remove();
    });
});
