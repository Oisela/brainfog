import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultContext } from "../vault";
import { GeraetEinstellung } from "./GeraetEinstellung";
async function tippe(feld, text) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
describe("GeraetEinstellung Komponente", () => {
    let ziel;
    let root;
    beforeEach(() => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    it("shows current device name and keeps save disabled when unchanged", async () => {
        const vault = {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "mein-pc",
            devices: ["mein-pc", "laptop"],
            stats: {},
        };
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault, wechsle: () => { }, fehler: null }, children: _jsx(GeraetEinstellung, {}) }));
        });
        const feld = ziel.querySelector("#geraetename-feld");
        expect(feld.value).toBe("mein-pc");
        const knopf = ziel.querySelector("button[type='submit']");
        expect(knopf.disabled).toBe(true);
    });
    it("keeps save disabled when empty or whitespace", async () => {
        const vault = {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "mein-pc",
            devices: ["mein-pc"],
            stats: {},
        };
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault, wechsle: () => { }, fehler: null }, children: _jsx(GeraetEinstellung, {}) }));
        });
        const feld = ziel.querySelector("#geraetename-feld");
        const knopf = ziel.querySelector("button[type='submit']");
        await tippe(feld, "   ");
        expect(knopf.disabled).toBe(true);
    });
    it("warns with honest text when existing name is entered but leaves save enabled", async () => {
        const vault = {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "mein-pc",
            devices: ["mein-pc", "frueheres-geraet"],
            stats: {},
        };
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault, wechsle: () => { }, fehler: null }, children: _jsx(GeraetEinstellung, {}) }));
        });
        const feld = ziel.querySelector("#geraetename-feld");
        const knopf = ziel.querySelector("button[type='submit']");
        await tippe(feld, "frueheres-geraet");
        // Button must remain enabled (downgraded to warning, allowing user to adopt former name)
        expect(knopf.disabled).toBe(false);
        expect(ziel.textContent).toContain("Name kommt schon in Logs vor; nur übernehmen, wenn das dieses Gerät war");
        expect(ziel.querySelector(".warnung")).not.toBeNull();
    });
    it("saves successfully and updates context on valid new or former name", async () => {
        let aktuelleVault = {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "mein-pc",
            devices: ["mein-pc", "frueheres-geraet"],
            stats: {},
        };
        const updatedVault = {
            ...aktuelleVault,
            device: "frueheres-geraet",
        };
        const mockApi = {
            geraetSetzen: vi.fn(async (name) => {
                expect(name).toBe("frueheres-geraet");
                return updatedVault;
            }),
        };
        const setVaultMock = vi.fn((v) => {
            aktuelleVault = v;
        });
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: {
                    vault: aktuelleVault,
                    wechsle: () => { },
                    fehler: null,
                    setVault: setVaultMock,
                }, children: _jsx(GeraetEinstellung, { api: mockApi }) }));
        });
        const feld = ziel.querySelector("#geraetename-feld");
        const knopf = ziel.querySelector("button[type='submit']");
        await tippe(feld, "frueheres-geraet");
        expect(knopf.disabled).toBe(false);
        await act(async () => {
            knopf.click();
        });
        expect(mockApi.geraetSetzen).toHaveBeenCalledWith("frueheres-geraet");
        expect(setVaultMock).toHaveBeenCalledWith(updatedVault);
        expect(ziel.textContent).toContain("Gerätename gespeichert.");
    });
    it("displays server error message if saving fails (e.g. invalid name format)", async () => {
        const vault = {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "mein-pc",
            devices: ["mein-pc"],
            stats: {},
        };
        const mockApi = {
            geraetSetzen: vi.fn(async () => {
                throw "Ungültiger Gerätename: Bitte 1–32 Zeichen aus a–z, 0–9 oder '-' verwenden.";
            }),
        };
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault, wechsle: () => { }, fehler: null }, children: _jsx(GeraetEinstellung, { api: mockApi }) }));
        });
        const feld = ziel.querySelector("#geraetename-feld");
        const knopf = ziel.querySelector("button[type='submit']");
        await tippe(feld, "Mein Ungueltiger Name!");
        await act(async () => {
            knopf.click();
        });
        expect(ziel.textContent).toContain("Ungültiger Gerätename: Bitte 1–32 Zeichen aus a–z, 0–9 oder '-' verwenden.");
        expect(feld.getAttribute("aria-invalid")).toBe("true");
    });
});
