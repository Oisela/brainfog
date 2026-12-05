import { describe, expect, it } from "vitest";
import * as wette from "./wette";
import { messeWette } from "./wette";
import { baueMock } from "./mock-applet";
import { testFeder } from "./test-applet";
describe("messeWette", () => {
    it("applies the preset with a new nr, lifts the lock and takes the first wert with that nr", async () => {
        const mock = baueMock(testFeder.meta, { messwert: (_n, p) => p.m * 10 });
        // A stale value (no nr, old nr) sent before the switch must not decide.
        mock.bruecke.annehmen(mock.ziel, { protokoll: 1, typ: "wert", name: "T", wert: 999 });
        mock.bruecke.annehmen(mock.ziel, { protokoll: 1, typ: "wert", name: "T", wert: 998, nr: 0 });
        const gemessen = await messeWette(mock.bruecke, "T", "masse-x4");
        expect(gemessen).toBe(40);
        const typen = mock.empfangen.map((n) => n.typ);
        expect(typen).toEqual(["preset", "sperre"]);
        expect(mock.empfangen[0]).toMatchObject({ name: "masse-x4", nr: 1 });
        expect(mock.empfangen[1]).toMatchObject({ aktiv: false });
    });
    it("ignores values of other quantities and other nr", async () => {
        const mock = baueMock(testFeder.meta, { stumm: true });
        const p = messeWette(mock.bruecke, "T", "masse-x4", { timeoutMs: 1000 });
        mock.sende({ typ: "wert", name: "omega", wert: 1, nr: 1 });
        mock.sende({ typ: "wert", name: "T", wert: 2, nr: 2 });
        mock.sende({ typ: "wert", name: "T", wert: 3 });
        mock.sende({ typ: "wert", name: "T", wert: 4, nr: 1 });
        mock.sende({ typ: "wert", name: "T", wert: 5, nr: 1 }); // only the first counts
        expect(await p).toBe(4);
    });
    it("times out without a measurement and lifts the lock again", async () => {
        const mock = baueMock(testFeder.meta, { stumm: true });
        const gemessen = await messeWette(mock.bruecke, "T", "masse-x4", { timeoutMs: 20 });
        expect(gemessen).toBeNull();
        const sperren = mock.empfangen.filter((n) => n.typ === "sperre");
        expect(sperren).toHaveLength(2);
        expect(sperren.every((n) => n.aktiv === false)).toBe(true);
    });
    it("stops listening after the result", async () => {
        const mock = baueMock(testFeder.meta, { stumm: true });
        const p = messeWette(mock.bruecke, "T", "masse-x4", { timeoutMs: 1000 });
        mock.sende({ typ: "wert", name: "T", wert: 4, nr: 1 });
        expect(await p).toBe(4);
        mock.sende({ typ: "wert", name: "T", wert: 6, nr: 1 }); // must not throw
    });
});
describe("wette module", () => {
    it("only measures; scoring is left to the core", () => {
        expect(Object.keys(wette).sort()).toEqual(["MESSUNG_TIMEOUT_MS", "messeWette"]);
    });
});
