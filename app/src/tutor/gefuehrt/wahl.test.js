// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { gemerkteWahl, merkeWahl } from "./wahl";
const stand = {
    modelle: [
        { id: "gross", name: "Groß", hinweis: "" },
        { id: "klein", name: "Klein", hinweis: "" },
    ],
    aufwaende: ["low", "medium"],
    modell: "gross",
    aufwand: "medium",
};
describe("gemerkteWahl", () => {
    beforeEach(() => localStorage.clear());
    it("uses the core's default without a stored choice", () => {
        expect(gemerkteWahl(stand)).toEqual({ modell: "gross", aufwand: "medium" });
    });
    it("keeps the stored effort, but the model is always `normal` of the connection", () => {
        merkeWahl({ aufwand: "low" });
        expect(gemerkteWahl(stand)).toEqual({ modell: "gross", aufwand: "low" });
    });
    it("no longer reads the old default model of this device (it went into the connection)", () => {
        localStorage.setItem("lern.tutorModell", "klein");
        expect(gemerkteWahl(stand).modell).toBe("gross");
    });
    it("falls back when the app no longer offers the stored effort", () => {
        merkeWahl({ aufwand: "hoch" });
        expect(gemerkteWahl(stand)).toEqual({ modell: "gross", aufwand: "medium" });
    });
});
