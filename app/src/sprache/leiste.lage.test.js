import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chat, spricht } from "../brett/chat";
import { NavigationKontext } from "../layout/navigation";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { sprachAufnahme } from "./aufnahme";
import { leiste } from "./LeisteKnoepfe";
import "./leiste.platz";
const kanaele = vi.hoisted(() => []);
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async () => null),
    Channel: class {
        onmessage;
        constructor() {
            kanaele.push(this);
        }
    },
}));
vi.mock("../steuerung/api", () => ({ stundeStart: vi.fn(async () => null) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const SCHLUESSELBUND = "Der Schlüsselbund des Systems antwortet nicht, darum kann die App den API-Schlüssel weder lesen noch speichern. Der Tutor über das Abo braucht keinen Schlüssel und läuft weiter.";
const STAND = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
const RUHE = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null };
// Test 29. 11.: while dictating, its text pushed the buttons into a second row and squeezed the field.
describe("the input row of the tutor bar keeps its buttons in every state", () => {
    let root;
    let box;
    let zustand;
    beforeEach(() => {
        localStorage.clear();
        chat.setze(RUHE);
        zustand = { stand: STAND, frage: null, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };
        vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => zustand);
        vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
        box = document.createElement("div");
        document.body.append(box);
        root = createRoot(box);
    });
    afterEach(async () => {
        await act(async () => sprachAufnahme.breche(sprachAufnahme.zustand().besitzer ?? ""));
        await act(async () => root.unmount());
        if (leiste.zustand().vorlesen)
            leiste.schalteVorlesen();
        chat.setze(RUHE);
        box.remove();
        vi.restoreAllMocks();
    });
    async function zeige() {
        await act(async () => root.render(_jsx(NavigationKontext.Provider, { value: { geheZu: vi.fn() }, children: _jsx(HansLeiste, { ansicht: "faecher", fach: "optik", blatt: null }) })));
    }
    const reihe = () => box.querySelector(".hans-eingabe");
    const meldung = () => box.querySelector(".hans-meldung");
    /** The row as it lies: its elements in order; nothing may come between, nothing go. */
    const lage = () => [...reihe().querySelectorAll("*")];
    const knopf = (name) => [...box.querySelectorAll("button")].find((b) => name.test(b.title || b.textContent || ""));
    /** Nothing of a state is written into the row itself: it gets its own place above. */
    const nurKnoepfe = () => expect(reihe().querySelector('[role="status"], [role="alert"]')).toBeNull();
    it("stays the same while ready, recording, thinking, writing and speaking", async () => {
        await zeige();
        const bereit = lage();
        expect(bereit.filter((e) => e.tagName === "BUTTON").length).toBeGreaterThanOrEqual(6);
        // Records, with the words heard so far.
        await act(async () => knopf(/^Diktieren/).click());
        expect(sprachAufnahme.zustand().phase).toBe("hoert");
        await act(async () => kanaele.at(-1).onmessage({ art: "teil", text: "Kannst du mir erklären, wie der Brewster-Winkel entsteht?" }));
        expect(meldung().textContent).toContain("Kannst du mir erklären");
        expect(meldung().textContent).toContain("Enter beendet, Esc verwirft");
        expect(box.querySelector('[data-testid="hans-schild"]').textContent).toBe("nimmt auf");
        expect(lage()).toEqual(bereit);
        nurKnoepfe();
        await act(async () => sprachAufnahme.breche(sprachAufnahme.zustand().besitzer));
        expect(meldung().textContent).toBe("");
        for (const [schild, neu] of [
            ["denkt", { frage: "Was ist der Brewster-Winkel?", live: "" }],
            ["schreibt", { frage: "Was ist der Brewster-Winkel?", live: "Der Winkel, bei dem" }],
        ]) {
            zustand = { ...zustand, ...neu };
            await zeige();
            expect(box.querySelector('[data-testid="hans-schild"]').textContent).toBe(schild);
            expect(lage()).toEqual(bereit);
            nurKnoepfe();
        }
        zustand = { ...zustand, frage: null, live: null };
        await act(async () => chat.setze({ stimme: "spricht" }));
        expect(box.querySelector('[data-testid="hans-schild"]').textContent).toBe("spricht");
        expect(lage()).toEqual(bereit);
    });
    it("puts the keychain message above the bar's line, closes it, and does not bring it back for the same cause", async () => {
        vi.mocked(invoke).mockImplementation(async (befehl) => {
            if (befehl === "stimme_sprich")
                throw SCHLUESSELBUND;
            return null;
        });
        await zeige();
        const bereit = lage();
        await act(async () => knopf(/^Vorlesen an/).click());
        await act(async () => {
            void spricht("Licht fällt auf Glas.");
            await new Promise((r) => setTimeout(r));
        });
        const fehler = meldung().querySelector('[data-testid="sprache-fehler"]');
        expect(fehler.textContent).toContain("Der Schlüsselbund des Systems antwortet nicht");
        // Above the line with the sign and above every button of the bar, so it covers none of them.
        const status = box.querySelector(".hans-status");
        expect(meldung().compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(lage()).toEqual(bereit);
        nurKnoepfe();
        await act(async () => fehler.querySelector("button").click());
        expect(meldung().querySelector('[data-testid="sprache-fehler"]')).toBeNull();
        await act(async () => {
            void spricht("Der zweite Satz.");
            await new Promise((r) => setTimeout(r));
        });
        expect(meldung().querySelector('[data-testid="sprache-fehler"]')).toBeNull();
    });
});
