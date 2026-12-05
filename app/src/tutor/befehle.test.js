import { describe, expect, it } from "vitest";
import { BEFEHLE, treffer } from "./befehle";
const namen = (eingabe) => treffer(eingabe).map((b) => b.name);
describe("slash commands", () => {
    it("a bare slash lists every command, in the order of the table", () => {
        expect(namen("/")).toEqual(BEFEHLE.map((b) => b.name));
    });
    it("typing filters by the start of the name, umlauts typed plain included", () => {
        expect(namen("/ue")).toEqual(["/üben"]);
        expect(namen("/üb")).toEqual(["/üben"]);
        expect(namen("/oeff")).toEqual(["/öffnen"]);
        expect(namen("/ERK")).toEqual(["/erklären"]);
        expect(namen("/n")).toEqual(["/notizen", "/neu"]);
        expect(namen("/sitzung-ue")).toEqual(["/sitzung-üben"]);
        expect(namen("/hilfe")).toEqual(["/hilfe-tasten", "/hilfe-wiederholen", "/hilfe-abgabe"]);
    });
    it("is quiet for a question, a space or no match", () => {
        expect(namen("Was ist /n?")).toEqual([]);
        expect(namen("/üben Optik")).toEqual([]);
        expect(namen("/xyz")).toEqual([]);
        expect(namen("")).toEqual([]);
    });
    it("has unique names, and only the board's commands lack a handling", () => {
        expect(new Set(BEFEHLE.map((b) => b.name)).size).toBe(BEFEHLE.length);
        expect(BEFEHLE.filter((b) => !b.handlung).map((b) => b.name)).toEqual(["/vorrechnen", "/tafel", "/unterlage"]);
    });
});
