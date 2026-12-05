import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultContext } from "../vault";
import { ORT_FRAGE_KEY, OrtFrage } from "./OrtFrage";
const befehle = vi.hoisted(() => ({ aussenEinstellung: vi.fn(), wetterOrtSetzen: vi.fn() }));
vi.mock("../einstellungen/befehle", () => befehle);
let root;
let wurzel;
const onOrt = vi.fn();
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
    localStorage.clear();
    onOrt.mockReset();
    befehle.wetterOrtSetzen.mockReset();
    befehle.aussenEinstellung.mockReset();
    befehle.aussenEinstellung.mockResolvedValue({ wetter_ort: null, kalender: null });
});
afterEach(async () => {
    await act(async () => root.unmount());
    wurzel.remove();
});
async function zeige() {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const vault = { vault: { root: "/vault" }, wechsle: () => { }, fehler: null };
    await act(async () => root.render(_jsx(VaultContext.Provider, { value: vault, children: _jsx(OrtFrage, { onOrt: onOrt }) })));
}
const frage = () => wurzel.querySelector('[data-testid="ort-frage"]');
const knopf = (text) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text);
const feld = () => wurzel.querySelector("#ort-frage-eingabe");
// React tracks the input value itself, so the native setter is needed for onChange to see it.
function tippe(text) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld(), text);
    feld().dispatchEvent(new Event("input", { bubbles: true }));
}
describe("OrtFrage", () => {
    it("asks without a place with an empty field, names no place and sends nothing", async () => {
        await zeige();
        expect(feld().value).toBe("");
        expect(frage().textContent).toContain("Open-Meteo");
        expect(knopf("Speichern").disabled).toBe(true);
        await act(async () => tippe("   "));
        expect(knopf("Speichern").disabled).toBe(true);
        expect(befehle.wetterOrtSetzen).not.toHaveBeenCalled();
    });
    it("with a place says nothing and stays quiet from then on", async () => {
        befehle.aussenEinstellung.mockResolvedValue({ wetter_ort: "Hamburg, Deutschland", kalender: null });
        await zeige();
        expect(frage()).toBeNull();
        expect(localStorage.getItem(ORT_FRAGE_KEY)).not.toBeNull();
    });
    it("saves the typed place, and the question is gone for good", async () => {
        befehle.wetterOrtSetzen.mockResolvedValue({ wetter_ort: "Berlin, Deutschland", kalender: null });
        await zeige();
        await act(async () => tippe(" Berlin "));
        await act(async () => knopf("Speichern").click());
        expect(befehle.wetterOrtSetzen).toHaveBeenCalledWith("Berlin");
        expect(onOrt).toHaveBeenCalledOnce();
        expect(frage()).toBeNull();
        // The place cleared later in the settings must not bring it back.
        await act(async () => root.unmount());
        wurzel.remove();
        befehle.aussenEinstellung.mockClear();
        await zeige();
        expect(frage()).toBeNull();
        expect(befehle.aussenEinstellung).not.toHaveBeenCalled();
    });
    it("„Nicht jetzt“ is remembered on this device and sends nothing", async () => {
        await zeige();
        await act(async () => knopf("Nicht jetzt").click());
        expect(frage()).toBeNull();
        expect(befehle.wetterOrtSetzen).not.toHaveBeenCalled();
        expect(localStorage.getItem(ORT_FRAGE_KEY)).toBe("nein");
        await act(async () => root.unmount());
        wurzel.remove();
        await zeige();
        expect(frage()).toBeNull();
    });
    it("without a connection the question stays and says so quietly", async () => {
        befehle.wetterOrtSetzen.mockRejectedValue("Der Wetterdienst ist gerade nicht erreichbar.");
        await zeige();
        await act(async () => tippe("Berlin"));
        await act(async () => knopf("Speichern").click());
        expect(frage().textContent).toContain("nicht erreichbar");
        expect(onOrt).not.toHaveBeenCalled();
        expect(localStorage.getItem(ORT_FRAGE_KEY)).toBeNull();
        expect(wurzel.querySelector(".fehler")).toBeNull();
    });
    it("does not ask when the settings cannot be read", async () => {
        befehle.aussenEinstellung.mockRejectedValue("kaputt");
        await zeige();
        expect(frage()).toBeNull();
    });
});
