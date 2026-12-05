import { describe, expect, it } from "vitest";
import { baueMock } from "./mock-applet";
import { pruefeApplet } from "./selbsttest";
import { testFeder } from "./test-applet";
const schnell = { bereitMs: 50, wertMs: 50 };
const lauf = (o = {}) => {
    const mock = baueMock(testFeder.meta, o);
    return { mock, ergebnis: pruefeApplet(testFeder.meta, mock.bruecke, schnell) };
};
describe("pruefeApplet", () => {
    it("passes for a correct applet and tests every preset", async () => {
        const { mock, ergebnis } = lauf();
        expect(await ergebnis).toEqual({ ok: true, fehler: [] });
        const presets = mock.empfangen.filter((n) => n.typ === "preset").map((n) => n.name);
        expect(presets).toEqual(Object.keys(testFeder.meta.presets));
        expect(mock.empfangen.filter((n) => n.typ === "szene")).toHaveLength(1);
        expect(mock.empfangen[0]).toMatchObject({ typ: "init" });
    });
    it("fails if there is no bereit within the time limit", async () => {
        const { ergebnis } = lauf({ stumm: true });
        const r = await ergebnis;
        expect(r.ok).toBe(false);
        expect(r.fehler[0]).toMatch(/kein bereit/);
    });
    it("fails if a preset is not accepted", async () => {
        const { ergebnis } = lauf({ ignoriertePresets: ["masse-x4"] });
        const r = await ergebnis;
        expect(r.ok).toBe(false);
        expect(r.fehler.join("\n")).toMatch(/preset masse-x4: kein wert für T mit nr 2/);
    });
    it("fails if bereit disagrees with meta.json", async () => {
        const { ergebnis } = lauf({ bereit: { presets: ["grundzustand"], version: 2, key: "anders" } });
        const r = await ergebnis;
        expect(r.ok).toBe(false);
        const text = r.fehler.join("\n");
        expect(text).toMatch(/key/);
        expect(text).toMatch(/version 2 statt 1/);
        expect(text).toMatch(/presets/);
    });
    it("is order-insensitive when comparing names", async () => {
        const { ergebnis } = lauf({ bereit: { parameter: ["m", "D", "A"] } });
        expect((await ergebnis).ok).toBe(true);
    });
});
