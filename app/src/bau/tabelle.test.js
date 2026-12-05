import { describe, expect, it } from "vitest";
import { rang, sortiert, zeitwert } from "./tabelle";
describe("sortiert", () => {
    const liste = [
        { id: "a", t: "2026-11-10T09:00:00+01:00" },
        { id: "ohne", t: null },
        { id: "b", t: "2026-11-12T09:00:00+01:00" },
        { id: "c", t: "2026-11-11" },
    ];
    const ids = (l) => l.map((x) => x.id);
    it("sorts by date both ways and keeps the undated last", () => {
        expect(ids(sortiert(liste, (x) => zeitwert(x.t), true))).toEqual(["b", "c", "a", "ohne"]);
        expect(ids(sortiert(liste, (x) => zeitwert(x.t), false))).toEqual(["a", "c", "b", "ohne"]);
        expect(ids(liste)).toEqual(["a", "ohne", "b", "c"]);
    });
    it("sorts by status in the known order, unknown last, ties as they came", () => {
        const reihe = ["neu", "geplant", "erledigt"];
        const st = [
            { id: "1", s: "erledigt" },
            { id: "2", s: "später" },
            { id: "3", s: "neu" },
            { id: "4", s: "erledigt" },
        ];
        expect(sortiert(st, (x) => rang(reihe, x.s), false).map((x) => x.id)).toEqual(["3", "1", "4", "2"]);
        expect(sortiert(st, (x) => rang(reihe, x.s), true).map((x) => x.id)).toEqual(["1", "4", "3", "2"]);
    });
    it("reads no date from nonsense", () => {
        expect(zeitwert("gestern")).toBeNull();
        expect(zeitwert(undefined)).toBeNull();
    });
});
