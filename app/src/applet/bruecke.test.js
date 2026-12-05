import { describe, expect, it, vi } from "vitest";
import { Bruecke } from "./bruecke";
function aufbau() {
    const gesendet = [];
    const ziel = { postMessage: (n, o) => void gesendet.push([n, o]) };
    const bruecke = new Bruecke(ziel);
    return { ziel, bruecke, gesendet };
}
const wert = { protokoll: 1, typ: "wert", name: "T", wert: 2 };
describe("Bruecke, incoming", () => {
    it("accepts a valid message from the applet window only", () => {
        const { ziel, bruecke } = aufbau();
        const l = vi.fn();
        bruecke.abonniere(l);
        expect(bruecke.annehmen(ziel, wert)).toBe(true);
        expect(l).toHaveBeenCalledWith({ typ: "wert", name: "T", wert: 2 });
        l.mockClear();
        expect(bruecke.annehmen({ postMessage() { } }, wert)).toBe(false); // another window
        expect(bruecke.annehmen(window_stub(), wert)).toBe(false);
        expect(bruecke.annehmen(null, wert)).toBe(false);
        expect(l).not.toHaveBeenCalled();
    });
    it("ignores malformed and foreign-protocol messages", () => {
        const { ziel, bruecke } = aufbau();
        const l = vi.fn();
        bruecke.abonniere(l);
        expect(bruecke.annehmen(ziel, { ...wert, protokoll: 2 })).toBe(false);
        expect(bruecke.annehmen(ziel, { ...wert, wert: "2" })).toBe(false);
        expect(bruecke.annehmen(ziel, "wert")).toBe(false);
        expect(l).not.toHaveBeenCalled();
    });
    it("stops delivering after unsubscribe", () => {
        const { ziel, bruecke } = aufbau();
        const l = vi.fn();
        const ab = bruecke.abonniere(l);
        ab();
        bruecke.annehmen(ziel, wert);
        expect(l).not.toHaveBeenCalled();
    });
});
function window_stub() {
    return {};
}
describe("Bruecke, outgoing", () => {
    it("sends every message with protokoll 1 to target origin *", () => {
        const { bruecke, gesendet } = aufbau();
        bruecke.init({ stufe: "H", farbschema: "hell", sprache: "de" });
        bruecke.sperre(true);
        bruecke.ausblenden(["regler", "werte"]);
        bruecke.sichtbar(false);
        expect(gesendet.map(([, o]) => o)).toEqual(["*", "*", "*", "*"]);
        expect(gesendet.map(([n]) => n)).toEqual([
            { protokoll: 1, typ: "init", stufe: "H", farbschema: "hell", sprache: "de" },
            { protokoll: 1, typ: "sperre", aktiv: true },
            { protokoll: 1, typ: "ausblenden", teile: ["regler", "werte"] },
            { protokoll: 1, typ: "sichtbar", aktiv: false },
        ]);
    });
    it("numbers presets and scenes consecutively per bridge", () => {
        const { bruecke, gesendet } = aufbau();
        expect(bruecke.preset("a")).toBe(1);
        expect(bruecke.szene({ preset: "b", parameter: { m: 2 }, fest: ["m"] })).toBe(2);
        expect(bruecke.reserviereNr()).toBe(3);
        expect(bruecke.preset("c", 3)).toBe(3);
        expect(gesendet.map(([n]) => n)).toEqual([
            { protokoll: 1, typ: "preset", name: "a", nr: 1 },
            { protokoll: 1, typ: "szene", nr: 2, preset: "b", parameter: { m: 2 }, fest: ["m"] },
            { protokoll: 1, typ: "preset", name: "c", nr: 3 },
        ]);
    });
    it("sends an empty list to show everything again", () => {
        const { bruecke, gesendet } = aufbau();
        bruecke.ausblenden([]);
        expect(gesendet[0][0]).toEqual({ protokoll: 1, typ: "ausblenden", teile: [] });
    });
});
