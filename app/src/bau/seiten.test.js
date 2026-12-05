// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { seiteFuerTaste } from "../einstellungen/seiten";
import { BAU_SEITE_KEY, BAU_SEITEN, bauHash, bauSeiteAusHash, gemerkteBauSeite } from "./seiten";
describe("Bau-Seiten", () => {
    beforeEach(() => {
        localStorage.clear();
        history.replaceState(null, "", "/");
    });
    it("has Stand, Neuerungen, Ideen, Feedback, Einblick and Features in order", () => {
        expect(BAU_SEITEN.map((s) => s.titel)).toEqual(["Stand", "Neuerungen", "Ideen", "Feedback", "Einblick", "Features"]);
    });
    it("reads its own address and the old settings addresses", () => {
        expect(bauSeiteAusHash(bauHash("einblick"))).toBe("einblick");
        expect(bauSeiteAusHash("#einstellungen/bau")).toBe("stand");
        expect(bauSeiteAusHash("#einstellungen/ideen")).toBe("ideen");
        expect(bauSeiteAusHash("#einstellungen/feedback")).toBe("feedback");
        expect(bauSeiteAusHash("#einstellungen/einblick")).toBe("einblick");
        expect(bauSeiteAusHash("#einstellungen/darstellung")).toBeNull();
        expect(bauSeiteAusHash("#bau/gibtsnicht")).toBeNull();
        expect(bauSeiteAusHash("")).toBeNull();
    });
    it("takes the address first, then the remembered page, else Stand", () => {
        expect(gemerkteBauSeite()).toBe("stand");
        localStorage.setItem(BAU_SEITE_KEY, "feedback");
        expect(gemerkteBauSeite()).toBe("feedback");
        history.replaceState(null, "", "/#einstellungen/ideen");
        expect(gemerkteBauSeite()).toBe("ideen");
    });
    it("walks the six pages with the arrows", () => {
        expect(seiteFuerTaste("stand", "ArrowDown", BAU_SEITEN)).toBe("neuerungen");
        expect(seiteFuerTaste("stand", "ArrowUp", BAU_SEITEN)).toBe("features");
        expect(seiteFuerTaste("feedback", "End", BAU_SEITEN)).toBe("features");
    });
});
