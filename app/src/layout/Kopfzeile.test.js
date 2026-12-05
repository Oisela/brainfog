import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { lektionFenster } from "../brett/lektion";
import { tafelReiter } from "../buehne/tafelReiter";
import { ABLAGE_ANSICHTEN, ORTE } from "./ansichten";
import { AblageReihe, Kopfzeile } from "./Kopfzeile";
vi.mock("../api", () => ({ autoSyncStand: async () => null, beiAutoSync: async () => () => { } }));
vi.mock("../update/VersionMarke", () => ({ default: () => _jsx("p", { "data-testid": "version-marke", children: "v0.0.0" }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("Kopfzeile", () => {
    let ziel;
    let root;
    const onWaehle = vi.fn();
    const onFokus = vi.fn();
    beforeEach(() => {
        tafelReiter.leere();
        onWaehle.mockClear();
        onFokus.mockClear();
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    async function zeige(aktiv) {
        await act(async () => {
            root.render(_jsxs(_Fragment, { children: [_jsx(Kopfzeile, { aktiv: aktiv, onWaehle: onWaehle, onFokus: onFokus, fokusKnopf: null }), _jsx(AblageReihe, { aktiv: aktiv, onWaehle: onWaehle })] }));
        });
    }
    const knopf = (name) => ziel.querySelector(`button[aria-label="${name}"]`);
    it("shows where a preparation stands; a click goes to Tutor and brings its window back (4. 12.)", async () => {
        await zeige("heute");
        expect(ziel.querySelector(".kopf-lauf")).toBeNull();
        act(() => {
            lektionFenster.oeffne({ uebung: true });
            lektionFenster.melde({ was: "Übung", art: "laeuft" });
            lektionFenster.setzeKlein(true);
        });
        const marke = () => ziel.querySelector(".kopf-lauf");
        expect(marke().textContent).toBe("Übung wird vorbereitet");
        act(() => lektionFenster.melde({ was: "Übung", art: "bereit" }));
        expect(marke().textContent).toBe("Übung ist fertig, öffnen");
        act(() => marke().click());
        expect(onWaehle).toHaveBeenCalledWith("tutor");
        expect(lektionFenster.klein()).toBe(false);
        act(() => lektionFenster.leere());
        expect(ziel.querySelector(".kopf-lauf")).toBeNull();
    });
    it("lists every preparation as its own chip in the middle, with its steps; a click opens that window (VH2)", async () => {
        await zeige("heute");
        let a = "", b = "";
        act(() => {
            a = lektionFenster.oeffne({ uebung: true });
            lektionFenster.melde({ was: "Übung", art: "laeuft" }, a, { vid: "A", fertig: 1, gesamt: 3 });
            b = lektionFenster.oeffne({});
            lektionFenster.melde({ was: "Lektion", art: "bereit" }, b, { vid: "B", fertig: 3, gesamt: 3 });
            lektionFenster.setzeKlein(true, b);
        });
        const marken = [...ziel.querySelectorAll(".kopf-mitte .kopf-lauf")];
        expect(marken.map((m) => m.textContent)).toEqual(["Übung wird vorbereitet (1/3)", "Lektion ist fertig, öffnen"]);
        expect(marken.map((m) => m.dataset.art)).toEqual(["laeuft", "bereit"]);
        act(() => marken[1].click());
        expect(onWaehle).toHaveBeenCalledWith("tutor");
        expect(lektionFenster.klein(b)).toBe(false);
        expect(lektionFenster.klein(a)).toBe(true);
        act(() => lektionFenster.leere());
        expect(ziel.querySelector(".kopf-mitte")).toBeNull();
    });
    it("carries the app symbol in front of the places (3. 12.)", async () => {
        await zeige("heute");
        const logo = ziel.querySelector(".kopfzeile > .kopf-symbol");
        expect(logo.getAttribute("alt")).toBe("Brainfog");
        expect(ziel.querySelector(".kopfzeile").firstElementChild).toBe(logo);
    });
    it("shows the places to learn, a rule, then the two of the workshop", async () => {
        await zeige("heute");
        const lernen = ziel.querySelector('nav[aria-label="Lernen"]');
        const werkstatt = ziel.querySelector('nav[aria-label="Werkstatt"]');
        expect([...lernen.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual([
            "Home",
            "Tutor",
            "Gehirn",
            "Cortex",
            "Dateien",
            "Schreiben",
        ]);
        expect([...werkstatt.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Bau", "Einstellungen"]);
        expect(ziel.querySelector(".kopf-teiler")).not.toBeNull();
        for (const o of ORTE.filter((o) => o.kuerzel)) {
            expect(knopf(o.titel).querySelector("kbd")?.textContent).toBe(o.kuerzel);
            expect(knopf(o.titel).getAttribute("title")).toContain(o.kuerzel);
        }
        expect(knopf("Einstellungen").getAttribute("aria-keyshortcuts")).toBe("Control+,");
        expect(knopf("Bau").querySelector('svg[data-symbol="aufgaben"]')).not.toBeNull();
    });
    it.each([
        ["heute", "Home"],
        ["eingang", "Home"],
        ["tutor", "Tutor"],
        ["gehirn", "Gehirn"],
        ["faecher", "Cortex"],
        ["wiederholen", "Cortex"],
        ["lernen", "Cortex"],
        ["dateien", "Dateien"],
        ["ablage", "Dateien"],
        ["notizen", "Dateien"],
        ["tafel", "Tafel"],
        ["schreiben", "Schreiben"],
        ["bau", "Bau"],
        ["einstellungen", "Einstellungen"],
    ])("marks the place of %s (%s) with aria-current, and only that one", async (ansicht, ort) => {
        await zeige(ansicht);
        const aktuell = [...ziel.querySelectorAll('header [aria-current="page"]')];
        expect(aktuell).toEqual([knopf(ort)]);
    });
    it("shows the tab Tafel only while there is a tafel, and puts it away with the minus on the open tab (3. 12.)", async () => {
        await zeige("heute");
        expect(ziel.querySelector('button[aria-label="Tafel"]')).toBeNull();
        await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
        expect(knopf("Tafel")).not.toBeNull();
        await zeige("tafel");
        await act(async () => knopf("Tafel schließen").click());
        expect(onWaehle).toHaveBeenLastCalledWith("tutor");
        expect(tafelReiter.stand().tafeln).toEqual([]);
    });
    it("leads each place to its view", async () => {
        await zeige("heute");
        await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
        for (const o of ORTE)
            await act(async () => knopf(o.titel).click());
        expect(onWaehle.mock.calls.map((c) => c[0])).toEqual([
            "heute",
            "tutor",
            "gehirn",
            "faecher",
            "dateien",
            "tafel",
            "schreiben",
            "bau",
            "einstellungen",
        ]);
    });
    it("keeps Übersicht and Wiederholen in the row of Cortex, drops Eingang from the menu", async () => {
        await zeige("heute");
        expect(ziel.querySelector('nav[aria-label="Cortex"]')).toBeNull();
        await zeige("dateien");
        expect(ziel.querySelector('nav[aria-label="Cortex"]')).toBeNull();
        await zeige("wiederholen");
        const reihe = ziel.querySelector('nav[aria-label="Cortex"]');
        expect([...reihe.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(ABLAGE_ANSICHTEN.map((a) => a.titel));
        expect(ABLAGE_ANSICHTEN.map((a) => a.titel)).toEqual(["Übersicht", "Wiederholen"]);
        expect(ziel.querySelector('button[aria-label="Eingang"]')).toBeNull();
        expect(knopf("Wiederholen").getAttribute("aria-current")).toBe("page");
        await act(async () => knopf("Übersicht").click());
        expect(onWaehle).toHaveBeenCalledWith("faecher");
    });
    it("keeps focus mode one click away and shows the version", async () => {
        await zeige("tutor");
        expect(knopf("Fokus-Modus").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+F");
        await act(async () => knopf("Fokus-Modus").click());
        expect(onFokus).toHaveBeenCalled();
        expect(ziel.querySelector('header [data-testid="version-marke"]')).not.toBeNull();
    });
    it("opens the feedback dialog from the header, with its shortcut in the tooltip", async () => {
        const anfrage = vi.fn();
        const weg = hoereFeedbackAnfragen(anfrage);
        await zeige("einstellungen");
        expect(knopf("Feedback").getAttribute("title")).toContain("Strg+Umschalt+M");
        await act(async () => knopf("Feedback").click());
        expect(anfrage).toHaveBeenCalledOnce();
        weg();
    });
    it("gives the focus back after a mouse click, a keyboard press stays on the place", async () => {
        await zeige("heute");
        const k = knopf("Cortex");
        act(() => k.focus());
        await act(async () => k.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
        expect(onWaehle).toHaveBeenCalledWith("faecher");
        expect(document.activeElement).toBe(k);
        await act(async () => k.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
        expect(document.activeElement).not.toBe(k);
    });
});
