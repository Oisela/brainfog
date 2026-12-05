// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { gemerkt, LEER, neueTabs, oeffne, schliesse } from "./tabs";
describe("tabs", () => {
    beforeEach(() => localStorage.clear());
    it("replaces the note of the tab on screen, a new tab goes beside it", () => {
        let s = oeffne(LEER, "a");
        expect(s).toEqual({ tabs: ["a"], aktiv: "a" });
        s = oeffne(s, "b");
        expect(s).toEqual({ tabs: ["b"], aktiv: "b" });
        s = oeffne(oeffne(s, "c", true), "a", true);
        expect(s).toEqual({ tabs: ["b", "c", "a"], aktiv: "a" });
        s = oeffne({ ...s, aktiv: "b" }, "d", true);
        expect(s.tabs).toEqual(["b", "d", "c", "a"]);
    });
    it("does not open a note twice, and opens a tab when the overview is on screen", () => {
        const s = { tabs: ["a", "b"], aktiv: "a" };
        expect(oeffne(s, "b")).toEqual({ tabs: ["a", "b"], aktiv: "b" });
        expect(oeffne({ ...s, aktiv: null }, "c")).toEqual({ tabs: ["a", "b", "c"], aktiv: "c" });
    });
    it("closing the tab on screen shows the next one, else the one before, else the overview", () => {
        const s = { tabs: ["a", "b", "c"], aktiv: "b" };
        expect(schliesse(s, "b")).toEqual({ tabs: ["a", "c"], aktiv: "c" });
        expect(schliesse({ ...s, aktiv: "c" }, "c")).toEqual({ tabs: ["a", "b"], aktiv: "b" });
        expect(schliesse({ ...s, aktiv: "a" }, "c")).toEqual({ tabs: ["a", "b"], aktiv: "a" });
        expect(schliesse({ tabs: ["a"], aktiv: "a" }, "a")).toEqual(LEER);
        expect(schliesse(s, "x")).toBe(s);
    });
    it("remembers the tabs, and reads anything broken as none", () => {
        const t = neueTabs(LEER);
        t.oeffne("a");
        t.oeffne("b", true);
        expect(gemerkt()).toEqual({ tabs: ["a", "b"], aktiv: "b" });
        t.uebersicht();
        expect(gemerkt()).toEqual({ tabs: ["a", "b"], aktiv: null });
        localStorage.setItem("lern.notizen.tabs", "{kaputt");
        expect(gemerkt()).toEqual(LEER);
        localStorage.setItem("lern.notizen.tabs", JSON.stringify({ tabs: ["a", 3, "a"], aktiv: "z" }));
        expect(gemerkt()).toEqual({ tabs: ["a"], aktiv: null });
    });
    it("takes over the one open page of earlier versions", () => {
        localStorage.setItem("lern.notizen.offen", "a");
        const t = neueTabs();
        expect(t.zustand()).toEqual({ tabs: ["a"], aktiv: "a" });
        expect(t.ausDemLetztenMal("a")).toBe(true);
        t.oeffne("b", true);
        expect(localStorage.getItem("lern.notizen.offen")).toBeNull();
    });
    it("knows which tabs come from last time until their note is seen", () => {
        const t = neueTabs({ tabs: ["a", "b"], aktiv: "a" });
        t.bestaetige((id) => id === "a");
        expect(t.ausDemLetztenMal("a")).toBe(false);
        expect(t.ausDemLetztenMal("b")).toBe(true);
        t.oeffne("b");
        expect(t.ausDemLetztenMal("b")).toBe(false);
    });
});
