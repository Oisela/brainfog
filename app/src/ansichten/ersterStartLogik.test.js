import { describe, expect, it } from "vitest";
import { claudeBereit, liesAlleEin, nurClaude } from "./ersterStartLogik";
const arten = [
    { art: "anthropic-api", name: "API", modelle: [] },
    { art: "claude-abo", name: "Abo", modelle: [] },
];
const modelle = { normal: "m", schnell: "m" };
function stand(teil, schluessel_da = {}) {
    return { daten: { schema: "1", verbindungen: [], tutoren: {}, ...teil }, arten, schluessel_da };
}
describe("claudeBereit", () => {
    it("is false without connections and for an API connection whose key is missing", () => {
        expect(claudeBereit(stand({}))).toBe(false);
        const api = { id: "v1", name: "API", art: "anthropic-api", modelle, schluessel: "anthropic-api-key" };
        expect(claudeBereit(stand({ verbindungen: [api] }))).toBe(false);
        expect(claudeBereit(stand({ verbindungen: [api] }, { v1: true }))).toBe(true);
    });
    it("counts the subscription only while `claude` is signed in, nor a kind this build lacks", () => {
        const abo = { id: "v1", name: "Abo", art: "claude-abo", modelle };
        expect(claudeBereit(stand({ verbindungen: [abo] }))).toBe(false);
        // Asked anew by the shell on every read, so after a restart the hint at the top stays away.
        expect(claudeBereit({ ...stand({ verbindungen: [abo] }), abo_angemeldet: true })).toBe(true);
        expect(claudeBereit({ ...stand({ verbindungen: [abo] }), abo_angemeldet: true }, "anthropic-api")).toBe(false);
        const api = { id: "v2", name: "API", art: "anthropic-api", modelle, schluessel: "k" };
        expect(claudeBereit({ ...stand({ verbindungen: [api] }, { v2: true }), arten: [arten[1]] })).toBe(false);
    });
    it("is false for the default the shell writes with the subscription engine (aus_alt), and for a broken file", () => {
        // Verbindungen::aus_alt(&Alt::default(), true): an API connection on the standard key, and the subscription.
        const ausAlt = stand({
            verbindungen: [
                { id: "api", name: "API-Schlüssel", art: "anthropic-api", modelle, schluessel: "anthropic-api-key" },
                { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle },
            ],
            tutoren: { frei: "api" },
        });
        expect(claudeBereit(ausAlt)).toBe(false);
        expect(claudeBereit({ ...ausAlt, schluessel_da: { api: true } })).toBe(true);
        expect(claudeBereit({ ...ausAlt, schluessel_da: { api: true }, kaputt: "kaputt" })).toBe(false);
    });
});
describe("nurClaude", () => {
    it("skips the Cortex page only when every chosen folder was set up elsewhere", () => {
        expect(nurClaude([])).toBe(false);
        expect(nurClaude([{ id: "a", schon_bekannt: true }])).toBe(true);
        expect(nurClaude([{ id: "a", schon_bekannt: true }, { id: "b", schon_bekannt: false }])).toBe(false);
    });
});
describe("liesAlleEin", () => {
    it("counts files over all vaults, stays running until the last is read and keeps going after a failure", async () => {
        const gesehen = [];
        await liesAlleEin(["a", "b", "c"], async (id, stand) => {
            if (id === "b")
                throw new Error("weg");
            stand(0, 2);
            stand(2, 2);
        }, (s) => gesehen.push(s));
        expect(gesehen.map((s) => [s.fertig, s.gesamt, s.laeuft])).toEqual([
            [0, 0, true],
            [0, 2, true],
            [2, 2, true],
            [2, 4, true],
            [4, 4, true],
            [4, 4, false],
        ]);
        expect(gesehen.at(-1)?.fehler).toEqual(["Error: weg"]);
    });
});
