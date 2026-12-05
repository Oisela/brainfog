import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TafelFlaeche } from "./TafelBuehne";
// The frame itself (sandbox, CSP, order of the scripts) is tested in applet/rahmen.test.ts.
vi.mock("../applet/AppletRahmen", () => ({
    AppletRahmen: ({ applet }) => _jsx("pre", { "data-testid": "rahmen", children: JSON.stringify(applet) }),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const ID = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";
function api(antwort) {
    return { tafel: vi.fn(() => antwort), codeUrl: (p) => `asset://localhost${p}` };
}
describe("TafelFlaeche", () => {
    let ziel;
    let root;
    async function zeige(a) {
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
        await act(async () => root.render(_jsx(TafelFlaeche, { id: ID, api: a })));
    }
    const rahmen = () => JSON.parse(ziel.querySelector("[data-testid=rahmen]")?.textContent ?? "null");
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    it("shows the tafel in the applet frame with its markup, data and script", async () => {
        const a = api(Promise.resolve({ tafel: { id: ID, titel: "Gitter" }, html: "<p>$x$</p>", skript: "/v/tafeln/t/tafel.js", daten: { wert: 1 } }));
        await zeige(a);
        expect(a.tafel).toHaveBeenCalledWith(ID);
        expect(rahmen()).toEqual({
            meta: { key: ID, titel: "Gitter", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
            codeUrl: "asset://localhost/v/tafeln/t/tafel.js",
            html: "<p>$x$</p>",
            daten: { wert: 1 },
        });
    });
    it("loads no script for a page without one", async () => {
        await zeige(api(Promise.resolve({ tafel: { id: ID, titel: "Gitter" }, html: "<p>x</p>", skript: null, daten: null })));
        expect(rahmen().codeUrl).toBe("");
    });
    it("names the reason when the core refuses the tafel", async () => {
        await zeige(api(Promise.reject("Die Tafel besteht die Prüfung nicht: `src=` …")));
        expect(ziel.querySelector(".fehler")?.textContent).toContain("besteht die Prüfung nicht");
        expect(rahmen()).toBeNull();
    });
});
