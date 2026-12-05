import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { miniAntworten } from "../api";
import { MiniTests } from "./MiniTests";
vi.mock("../api", async (original) => ({
    ...(await original()),
    miniStarten: vi.fn(async () => ({
        sitzung: "S1",
        fragen: [{ karte: "K1", frage: "Was bricht Licht?", optionen: [{ index: 0, text: "Linse" }], mehrfach: false, thema_titel: null }],
    })),
    miniAntworten: vi.fn(),
}));
function knopf(wurzel, text) {
    const b = [...wurzel.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
    if (!b)
        throw new Error(`no button ${text}`);
    return b;
}
describe("Mini-Test", () => {
    it("writes one answer on a double click, and the button comes back after an error", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        const stand = { frei: [{ thema: "T1", titel: "Optik", fragen: 1 }], warten: [], zuletzt: null };
        await act(async () => root.render(_jsx(MiniTests, { fachId: "F1", stand: stand, onFertig: () => { } })));
        await act(async () => knopf(wurzel, "Mini-Test starten").click());
        await act(async () => knopf(wurzel, "Linse").click());
        vi.mocked(miniAntworten).mockRejectedValueOnce("Vault gesperrt");
        await act(async () => knopf(wurzel, "Prüfen").click());
        expect(wurzel.textContent).toContain("Vault gesperrt");
        expect(knopf(wurzel, "Prüfen").disabled).toBe(false);
        vi.mocked(miniAntworten).mockClear();
        let antworten = () => { };
        vi.mocked(miniAntworten).mockImplementationOnce(() => new Promise((r) => (antworten = r)));
        await act(async () => {
            knopf(wurzel, "Prüfen").click();
            knopf(wurzel, "Prüfen").click();
        });
        expect(miniAntworten).toHaveBeenCalledTimes(1);
        expect(knopf(wurzel, "Prüfen").disabled).toBe(true);
        await act(async () => antworten({ richtig: true, richtige: [0], erklaerung: "" }));
        expect(wurzel.textContent).toContain("Richtig.");
        await act(async () => root.unmount());
        wurzel.remove();
    });
});
