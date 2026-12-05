import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Infofeld } from "./Infofeld";
const GUTHABEN = { budget_usd: 10, ausgegeben_usd: 1, rest_usd: 9, zeitraum: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} };
let root;
let wurzel;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
    await act(async () => root.unmount());
    wurzel.remove();
});
async function zeige(guthaben, kalender) {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(_jsx(Infofeld, { guthaben: guthaben, kalender: kalender })));
}
const feld = () => wurzel.querySelector('[data-testid="infofeld"]');
describe("Infofeld", () => {
    it("is not there when it knows nothing", async () => {
        await zeige(null, null);
        expect(feld()).toBeNull();
    });
    it("shows credit and appointments", async () => {
        await zeige(GUTHABEN, { termine: [{ titel: "Klavierstunde", von: "17:00", bis: "18:00", vorbei: false }], stand_tage: 0 });
        expect(feld().textContent).toContain("9,00 $ von 10 $");
        expect(feld().textContent).toContain("17:00 Klavierstunde");
    });
    it("names an older calendar and an empty day quietly", async () => {
        await zeige(null, { termine: [], stand_tage: 1 });
        expect(feld().textContent).toContain("Heute keine Termine");
        expect(feld().textContent).toContain("Stand von gestern");
        expect(wurzel.querySelector(".fehler")).toBeNull();
    });
});
