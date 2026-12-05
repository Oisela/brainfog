import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));
vi.mock("./releaseCheck", () => ({
    checkReleases: vi.fn(async () => ({
        current: "0.1.0",
        privateRepo: false,
        stale: false,
        releases: [
            {
                version: "0.2.0",
                date: null,
                pageUrl: "https://github.com/Oisela/lernplattform-releases/releases/tag/v0.2.0",
                assets: { windows: "https://x/setup.exe", linux: "https://x/app.AppImage" },
            },
        ],
    })),
}));
import { invoke } from "@tauri-apps/api/core";
import { UpdateKnopf } from "./UpdateHinweis";
let aufraeumen = null;
afterEach(() => {
    aufraeumen?.();
    aufraeumen = null;
});
async function knopf(kanal) {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === "update_kanal")
            return kanal();
        throw new Error(`unerwartet: ${cmd}`);
    });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(_jsx(UpdateKnopf, {})));
    aufraeumen = () => {
        act(() => root.unmount());
        wurzel.remove();
    };
    return wurzel.querySelector("button");
}
describe("useUpdateCheck", () => {
    it("shows the update button with an update channel", async () => {
        const b = await knopf(async () => true);
        expect(b?.textContent).toBe("Update verfügbar: v0.2.0");
    });
    it("shows nothing in a test build without update channel", async () => {
        expect(await knopf(async () => false)).toBeNull();
    });
    it("shows nothing when the channel cannot be asked", async () => {
        expect(await knopf(async () => Promise.reject(new Error("unknown command")))).toBeNull();
    });
});
