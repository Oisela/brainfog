import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Feld } from "./Spieler";
import { Steuerung } from "./steuerung";
import { fakeKern, stand } from "./testdaten";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
/** The draft of the answer outlives the player: the tutor window or a view switch loses nothing. */
describe("Entwurf im Antwortfeld", () => {
    let ziel;
    let root;
    let s;
    beforeEach(async () => {
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        s = new Steuerung(fakeKern(stand(), (_a, _t, vorher) => vorher).api, () => 0);
        await s.starte("L", null);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    async function zeige() {
        root = createRoot(ziel);
        await act(async () => {
            const st = s.zustand().stand;
            root.render(_jsx(Feld, { steuerung: s, stand: st, aktuell: s.aktuell(), auswahl: [], setAuswahl: () => { }, onZurueck: () => { } }));
        });
    }
    const feld = () => ziel.querySelector("[data-testid=denkfeld]");
    async function tippe(text) {
        await act(async () => {
            const setze = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
            setze.call(feld(), text);
            feld().dispatchEvent(new Event("input", { bubbles: true }));
        });
    }
    it("comes back after the player was gone, and leaves once sent", async () => {
        await zeige();
        await tippe("omega = sqrt(D/m)");
        expect(feld().hasAttribute("data-gesendet")).toBe(false);
        expect(feld().hasAttribute("data-bewahrt")).toBe(true);
        act(() => root.unmount());
        await zeige();
        expect(feld().value).toBe("omega = sqrt(D/m)");
        await act(async () => {
            ziel.querySelector(".denkfeld-knopf").click();
        });
        // Sent as it is: no unsent input any more, and nothing to bring back.
        expect(feld().hasAttribute("data-gesendet")).toBe(true);
        act(() => root.unmount());
        await zeige();
        expect(feld().value).toBe("");
    });
});
