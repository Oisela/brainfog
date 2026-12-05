// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { legeHin, liesBesuch, liesLage, merkeBesuch, merkeLage } from "./sternbild-lage";
import { knoten } from "./testdaten";
import { baueWolke, beruhige } from "./wolke-kraefte";
describe("what the device remembers", () => {
    beforeEach(() => localStorage.clear());
    it("keeps put-down points per vault, rounded, one beside the other", () => {
        merkeLage("v", "a", { x: 10.4, y: -3.6 });
        merkeLage("v", "b", { x: 1, y: 2 });
        merkeLage("v", "a", { x: 11, y: 4 });
        expect([...liesLage("v")]).toEqual([
            ["a", { x: 11, y: 4 }],
            ["b", { x: 1, y: 2 }],
        ]);
        expect(liesLage("anderer").size).toBe(0);
        expect(localStorage.getItem("lern.brain.lage.v")).toBe('{"a":[11,4],"b":[1,2]}');
    });
    it("puts a point down so that nothing moves it, while the others settle around it", () => {
        merkeLage("v", "a", { x: 500, y: -300 });
        const w = baueWolke([knoten("a"), knoten("b")], [{ von: "a", nach: "b", art: "folgt", staerke: 1, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig" }]);
        const b = { ...w.punkte[1] };
        legeHin(w, liesLage("v"));
        beruhige(w);
        expect(w.punkte[0]).toMatchObject({ x: 500, y: -300, fest: true });
        expect(w.punkte[1].fest).toBe(false);
        expect(w.punkte[1].x).not.toBe(b.x);
    });
    it("takes anything unreadable for empty", () => {
        localStorage.setItem("lern.brain.lage.v", "{kaputt");
        expect(liesLage("v").size).toBe(0);
        localStorage.setItem("lern.brain.lage.v", '{"a":[1],"b":"x","c":[1,2]}');
        expect([...liesLage("v").keys()]).toEqual(["c"]);
        localStorage.setItem("lern.brain.besuch.v", "kaputt");
        expect(liesBesuch("v")).toBeNull();
        localStorage.setItem("lern.brain.besuch.v", '{"tag":1}');
        expect(liesBesuch("v")).toBeNull();
    });
    it("keeps the last visit per vault", () => {
        expect(liesBesuch("v")).toBeNull();
        merkeBesuch("v", { tag: "2026-11-02", gezeigt: ["a"] });
        expect(liesBesuch("v")).toEqual({ tag: "2026-11-02", gezeigt: ["a"] });
        expect(liesBesuch("anderer")).toBeNull();
    });
});
