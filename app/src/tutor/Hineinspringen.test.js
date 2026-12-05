import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationKontext } from "../layout/navigation";
import { blattReihenfolge, Hineinspringen, planAusBlatt } from "./Hineinspringen";
const m = vi.hoisted(() => ({
    alleBlaetter: vi.fn(),
    whiteboardsListe: vi.fn(),
    whiteboardOeffnen: vi.fn(),
    stand: vi.fn(),
    oeffne: vi.fn(),
    lies: vi.fn(),
    planWeiter: vi.fn(),
    go: vi.fn(),
    blattDatei: vi.fn(),
    blattWhiteboard: vi.fn(),
    setze: vi.fn(),
    frisch: vi.fn(),
}));
vi.mock("../api", () => ({ alleBlaetter: m.alleBlaetter }));
vi.mock("../brett/api", () => ({ whiteboardsListe: m.whiteboardsListe, whiteboardOeffnen: m.whiteboardOeffnen }));
vi.mock("../brett/lektion", () => ({
    lektionApi: { stand: m.stand },
    lektionFenster: { oeffne: m.oeffne },
    plan: { lies: m.lies },
    planWeiter: m.planWeiter,
}));
vi.mock("../brett/uebung", () => ({ uebungApi: { go: m.go } }));
vi.mock("../brett/seite", () => ({ tutorBrett: { setze: m.setze } }));
vi.mock("../cortex/aufgaben", () => ({ blattDatei: m.blattDatei, blattWhiteboard: m.blattWhiteboard }));
vi.mock("./frei/steuerung", () => ({ freiSteuerung: { frisch: m.frisch } }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const teil = (nr, stand = "offen", titel = null) => ({
    nr,
    titel,
    punkte: 1,
    abgabe: null,
    abgabe_ab: null,
    stand,
    uebung: "offen",
    zweck: "koennen",
    am: null,
    wieder: false,
    themen: [],
    quelle: null,
    link: null,
    hinweise: [],
    lektionen: [],
    notizen: [],
    ansatz: null,
});
const blatt = (id, teile, mehr = {}) => ({
    id,
    titel: `Blatt ${id}`,
    fach: "optik",
    abgabe: null,
    abgabe_ab: null,
    link: `${id}.pdf`,
    zweck: "koennen",
    frist: null,
    teile,
    offen: teile.filter((t) => t.stand === "offen").length,
    allein: 0,
    hilfe: 0,
    ...mehr,
});
describe("plan from a sheet", () => {
    it("groups the parts under their task and begins at the first part to do", () => {
        const b = blatt("8", [teil("1a", "allein"), teil("1b", "offen", "Frequenz"), teil("1c"), teil("2"), teil("3a")]);
        expect(planAusBlatt(b)).toEqual({
            plan: {
                titel: "Blatt 8",
                schritte: [
                    { titel: "Aufgabe 1", teile: ["b) Frequenz", "c)"] },
                    { titel: "Aufgabe 2" },
                    { titel: "Aufgabe 3", teile: ["a)"] },
                ],
            },
            aufgaben: [1, 2, 3],
        });
    });
    it("takes the whole sheet when everything is done, and none without numbers", () => {
        expect(planAusBlatt(blatt("1", [teil("1", "allein"), teil("2", "hilfe")]))?.aufgaben).toEqual([1, 2]);
        expect(planAusBlatt(blatt("1", [teil("Bonus")]))).toBeNull();
        expect(planAusBlatt(blatt("1", []))).toBeNull();
    });
    it("puts open sheets first, the nearest deadline first", () => {
        const fertig = blatt("f", [teil("1", "allein")]);
        const spaet = blatt("s", [teil("1")], { frist: { bis: "2026-12-20", ab: null, tage: 17 } });
        const bald = blatt("b", [teil("1")], { frist: { bis: "2026-12-05", ab: null, tage: 2 } });
        const vorbei = blatt("v", [teil("1")], { frist: { bis: "2026-12-01", ab: null, tage: -2 } });
        expect(blattReihenfolge([["Optik", fertig], ["Optik", vorbei], ["Optik", spaet], ["Optik", bald]]).map(([, b]) => b.id)).toEqual(["b", "s", "v", "f"]);
    });
});
describe("Gleich hineinspringen", () => {
    let root;
    let box;
    const nav = { geheZu: vi.fn() };
    const onZu = vi.fn();
    const B8 = blatt("8", [teil("1a", "allein"), teil("1b")]);
    beforeEach(() => {
        Object.values(m).forEach((f) => f.mockReset().mockResolvedValue(undefined));
        nav.geheZu.mockReset();
        onZu.mockReset();
        m.alleBlaetter.mockResolvedValue([["Optik", B8]]);
        m.blattDatei.mockResolvedValue({ vault: "v", datei: { kennung: "d8", pfad: "Optik/Blatt 8.pdf" } });
        m.whiteboardOeffnen.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
        m.go.mockResolvedValue({ kopf: { id: "neu", titel: "Blatt 8" } });
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
    });
    async function zeige(art = "uebung") {
        await act(async () => {
            root.render(_jsx(NavigationKontext.Provider, { value: nav, children: _jsx(Hineinspringen, { art: art, onZu: onZu }) }));
        });
        await act(async () => { });
    }
    const ziele = () => [...document.querySelectorAll('[data-testid="sprung-liste"] button')];
    async function klick(text) {
        const k = ziele().find((b) => b.textContent?.includes(text));
        expect(k).toBeDefined();
        await act(async () => k.click());
    }
    it("goes straight back into the running exercise of the sheet", async () => {
        m.blattWhiteboard.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
        m.stand.mockResolvedValue({ ablauf: "uebung", fertig: false });
        await zeige();
        await klick("Blatt 8");
        expect(m.whiteboardOeffnen).toHaveBeenCalledWith("w1");
        expect(m.setze).toHaveBeenCalledWith({ art: "brett", brett: "w1", titel: "Blatt 8" });
        expect(m.go).not.toHaveBeenCalled();
        expect(nav.geheZu).toHaveBeenCalledWith("tutor");
        expect(onZu).toHaveBeenCalled();
    });
    it("begins a new exercise at once, without a preparation, at the first open part", async () => {
        m.blattWhiteboard.mockResolvedValue(null);
        await zeige();
        await klick("Blatt 8");
        expect(m.go).toHaveBeenCalledWith({ cortex: null, blatt: "d8", aufgaben: [1], theorie_zuerst: false, selbst: true, pruefung: "8" }, { titel: "Blatt 8", schritte: [{ titel: "Aufgabe 1", teile: ["b)"] }] }, null);
        expect(m.setze).toHaveBeenCalledWith({ art: "brett", brett: "neu", titel: "Blatt 8" });
        expect(m.planWeiter).toHaveBeenCalledWith("neu");
        expect(nav.geheZu).toHaveBeenCalledWith("tutor");
    });
    it("begins anew when the sheet's exercise is finished", async () => {
        m.blattWhiteboard.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
        m.stand.mockResolvedValue({ ablauf: "uebung", fertig: true });
        await zeige();
        await klick("Blatt 8");
        expect(m.go).toHaveBeenCalled();
        expect(m.whiteboardOeffnen).not.toHaveBeenCalled();
    });
    it("says why when the sheet's file is missing and stays open", async () => {
        m.blattDatei.mockResolvedValue(null);
        await zeige();
        await klick("Blatt 8");
        expect(document.querySelector('[role="alert"]')?.textContent).toContain("liegt nicht auf diesem Gerät");
        expect(nav.geheZu).not.toHaveBeenCalled();
        expect(onZu).not.toHaveBeenCalled();
    });
    it("lists lesson boards, unfinished first, and opens one", async () => {
        m.whiteboardsListe.mockResolvedValue([
            { id: "l1", titel: "Brechung", cortex: "", zuletzt: "" },
            { id: "u1", titel: "Blatt 8", cortex: "", zuletzt: "" },
            { id: "l2", titel: "Beugung", cortex: "", zuletzt: "" },
        ]);
        m.stand.mockImplementation(async (id) => id === "u1" ? { ablauf: "uebung", fertig: false } : { ablauf: "lektion", fertig: id === "l1" });
        m.whiteboardOeffnen.mockResolvedValue({ id: "l2", titel: "Beugung" });
        await zeige("lektion");
        expect(ziele().map((b) => b.querySelector("span")?.textContent)).toEqual(["Beugung", "Brechung"]);
        await klick("Beugung");
        expect(m.whiteboardOeffnen).toHaveBeenCalledWith("l2");
        expect(nav.geheZu).toHaveBeenCalledWith("tutor");
    });
    it("opens the lesson window for a new lesson", async () => {
        m.whiteboardsListe.mockResolvedValue([]);
        await zeige("lektion");
        const neu = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Neue Lektion"));
        await act(async () => neu.click());
        expect(m.oeffne).toHaveBeenCalledWith({ cortex: null });
        expect(nav.geheZu).toHaveBeenCalledWith("tutor");
    });
});
