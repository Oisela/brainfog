import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KalenderEinstellung, WetterEinstellung } from "./SeiteHeute";
const befehle = vi.hoisted(() => ({
    aussenEinstellung: vi.fn(),
    wetterOrtSetzen: vi.fn(),
    kalenderSetzen: vi.fn(),
}));
vi.mock("./befehle", async (original) => ({
    ...(await original()),
    ...befehle,
}));
const GEHEIM = "https://kalender.example/ical/geheim-token/basic.ics";
const AUS = { wetter_ort: null, kalender: null };
let root;
let wurzel;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    befehle.aussenEinstellung.mockResolvedValue(AUS);
});
afterEach(async () => {
    await act(async () => root.unmount());
    wurzel.remove();
    vi.resetAllMocks();
});
function tippe(feld, text) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value").set;
    setter.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
}
async function sende(form) {
    await act(async () => {
        wurzel
            .querySelector(`[data-testid="${form}"]`)
            .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
}
describe("KalenderEinstellung", () => {
    it("keeps the address out of the page after saving", async () => {
        befehle.kalenderSetzen.mockResolvedValue({ wetter_ort: null, kalender: "adresse" });
        await act(async () => root.render(_jsx(KalenderEinstellung, {})));
        const feld = wurzel.querySelector("#kalender-quelle");
        expect(feld.type).toBe("password");
        await act(async () => tippe(feld, GEHEIM));
        await sende("kalender");
        expect(befehle.kalenderSetzen).toHaveBeenCalledWith(GEHEIM);
        expect(wurzel.innerHTML).not.toContain("geheim-token");
        expect(wurzel.querySelector("#kalender-quelle")).toBeNull();
        expect(wurzel.textContent).toContain("nur dieses Gerät");
    });
    it("removes the calendar with one click", async () => {
        befehle.aussenEinstellung.mockResolvedValue({ wetter_ort: null, kalender: "datei" });
        befehle.kalenderSetzen.mockResolvedValue(AUS);
        await act(async () => root.render(_jsx(KalenderEinstellung, {})));
        await act(async () => wurzel.querySelector("button").click());
        expect(befehle.kalenderSetzen).toHaveBeenCalledWith("");
        expect(wurzel.querySelector("#kalender-quelle")).not.toBeNull();
    });
    it("names a wrong entry calmly and keeps it for correcting", async () => {
        befehle.kalenderSetzen.mockRejectedValue("Das geht nur mit einer https-Adresse: Die Adresse ist geheim.");
        await act(async () => root.render(_jsx(KalenderEinstellung, {})));
        const feld = wurzel.querySelector("#kalender-quelle");
        await act(async () => tippe(feld, "http://x.example/k.ics"));
        await sende("kalender");
        const meldung = wurzel.querySelector("#kalender-meldung");
        expect(meldung.textContent).toContain("https");
        expect(meldung.className).not.toContain("fehler");
    });
});
describe("WetterEinstellung", () => {
    it("is off without a place and sends nothing until saved", async () => {
        await act(async () => root.render(_jsx(WetterEinstellung, {})));
        expect(befehle.wetterOrtSetzen).not.toHaveBeenCalled();
        expect(wurzel.querySelector("#wetter-ort").value).toBe("");
        expect(wurzel.querySelector("button[type=submit]").disabled).toBe(true);
    });
    it("takes the name the service found", async () => {
        befehle.wetterOrtSetzen.mockResolvedValue({ wetter_ort: "Berlin, Deutschland", kalender: null });
        await act(async () => root.render(_jsx(WetterEinstellung, {})));
        const feld = wurzel.querySelector("#wetter-ort");
        await act(async () => tippe(feld, "berlin"));
        await sende("wetter");
        expect(befehle.wetterOrtSetzen).toHaveBeenCalledWith("berlin");
        expect(wurzel.querySelector("#wetter-ort").value).toBe("Berlin, Deutschland");
    });
    it("stays calm without a connection", async () => {
        befehle.wetterOrtSetzen.mockRejectedValue("Der Wetterdienst ist gerade nicht erreichbar.");
        await act(async () => root.render(_jsx(WetterEinstellung, {})));
        await act(async () => tippe(wurzel.querySelector("#wetter-ort"), "Berlin"));
        await sende("wetter");
        const meldung = wurzel.querySelector("#wetter-meldung");
        expect(meldung.textContent).toContain("nicht erreichbar");
        expect(meldung.className).not.toContain("fehler");
    });
});
