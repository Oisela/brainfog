import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { ChatGptAnmeldung } from "./ChatGptAnmeldung";
vi.mock("../api", async (original) => ({
    ...(await original()),
    chatgptStand: vi.fn(async () => ({ angemeldet: false, email: null })),
    chatgptAnmelden: vi.fn(async () => ({ angemeldet: true, email: null })),
    chatgptAbmelden: vi.fn(async () => undefined),
}));
async function zeige() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(_jsx(ChatGptAnmeldung, {})));
    await act(async () => vi.waitFor(() => expect(api.chatgptStand).toHaveBeenCalled()));
    return {
        wurzel,
        unmount: async () => {
            await act(async () => root.unmount());
            wurzel.remove();
        },
    };
}
function knopf(w, text) {
    return Array.from(w.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
}
describe("ChatGptAnmeldung", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(api.chatgptStand).mockResolvedValue({ angemeldet: false, email: null });
        vi.mocked(api.chatgptAnmelden).mockResolvedValue({ angemeldet: true, email: "a@b.org" });
        vi.mocked(api.chatgptAbmelden).mockResolvedValue(undefined);
    });
    it("shows sign-in button, signs in to Angemeldet, and signs out via Abmelden", async () => {
        const { wurzel, unmount } = await zeige();
        const anmelden = knopf(wurzel, "Mit ChatGPT anmelden");
        expect(anmelden).toBeDefined();
        await act(async () => {
            anmelden.click();
        });
        expect(api.chatgptAnmelden).toHaveBeenCalledTimes(1);
        await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Angemeldet als a@b.org")));
        const abmelden = knopf(wurzel, "Abmelden");
        expect(abmelden).toBeDefined();
        await act(async () => {
            abmelden.click();
        });
        expect(api.chatgptAbmelden).toHaveBeenCalledTimes(1);
        await act(async () => vi.waitFor(() => expect(knopf(wurzel, "Mit ChatGPT anmelden")).toBeDefined()));
        await unmount();
    });
    it("shows a calm error sentence when sign-in fails", async () => {
        vi.mocked(api.chatgptAnmelden).mockRejectedValueOnce("Die Anmeldung schlug fehl.");
        const { wurzel, unmount } = await zeige();
        await act(async () => {
            knopf(wurzel, "Mit ChatGPT anmelden").click();
        });
        await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Die Anmeldung schlug fehl.")));
        await unmount();
    });
});
