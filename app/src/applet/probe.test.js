import { afterEach, describe, expect, it, vi } from "vitest";
import { Bruecke } from "./bruecke";
import { PROBE_FRIST_MS, probe } from "./probe";
// A stand-in for the tile's window: records what the host sends, answers through `annehmen`.
function aufbau() {
    const gesendet = [];
    const ziel = { postMessage: (n) => void gesendet.push(n) };
    const bruecke = new Bruecke(ziel);
    const sag = (d) => bruecke.annehmen(ziel, { protokoll: 1, ...d });
    return { gesendet, bruecke, sag };
}
afterEach(() => vi.useRealTimers());
describe("probe", () => {
    it("asks the tile for a probe and gathers the findings of every step until probe_ende", async () => {
        const { gesendet, bruecke, sag } = aufbau();
        const laeuft = probe(bruecke);
        expect(gesendet).toEqual([{ protokoll: 1, typ: "probe", nr: 1 }]);
        sag({ typ: "probe", nr: 1, schritt: 1, befunde: [], teile: ["linie"] });
        // Another probe's answers and other messages do not count.
        sag({ typ: "probe", nr: 9, schritt: 1, befunde: ["fremd"], teile: ["fremd"] });
        sag({ typ: "puls" });
        sag({ typ: "probe", nr: 1, schritt: 2, befunde: ["Schritt 2: „λ“ überdeckt „E“", `Schritt 2: ${"x".repeat(400)}\nzweite Zeile`], teile: ["deckel", "linie", "regler-lambda"] });
        sag({ typ: "probe_ende", nr: 1, schritte: 2, teile: ["deckel", "linie", "regler-lambda"], regler: ["lambda"], bereiche: [{ name: "lambda", von: -2, bis: 2 }] });
        // In the form of `wb_probe`: each part with the first step it is seen in, each finding with its step, one line of at most 300 characters.
        const e = await laeuft;
        expect(e).toEqual({
            schritte: 2,
            teile: [
                { name: "linie", ab: 1 },
                { name: "deckel", ab: 2 },
                { name: "regler-lambda", ab: 2 },
            ],
            regler: [{ name: "lambda", von: -2, bis: 2 }],
            befunde: [
                { schritt: 2, text: "Schritt 2: „λ“ überdeckt „E“" },
                { schritt: 2, text: expect.stringMatching(/^Schritt 2: x+…$/) },
            ],
        });
        expect([...e.befunde[1].text].length).toBe(300);
    });
    it("hands the marks of the Drehbuch to the tile, each at its step", () => {
        const { gesendet, bruecke } = aufbau();
        const zeichen = [{ schritt: 2, zeige: { art: "kreis", teil: "deckel" } }];
        void probe(bruecke, zeichen).catch(() => { });
        expect(gesendet).toEqual([{ protokoll: 1, typ: "probe", nr: 1, zeichen }]);
    });
    it("gives up after the time limit, so a hung tile cannot hold the preparation", async () => {
        vi.useFakeTimers();
        const { bruecke } = aufbau();
        const laeuft = probe(bruecke);
        const erwartung = expect(laeuft).rejects.toThrow(/keine Antwort/);
        vi.advanceTimersByTime(PROBE_FRIST_MS + 1);
        await erwartung;
    });
    it("a slider whose range the tile did not report is left out, so the core refuses commands to it", async () => {
        const { bruecke, sag } = aufbau();
        const laeuft = probe(bruecke);
        sag({ typ: "probe_ende", nr: 1, schritte: 0, teile: [], regler: ["lambda"] });
        await expect(laeuft).resolves.toMatchObject({ regler: [], teile: [], befunde: [] });
    });
});
