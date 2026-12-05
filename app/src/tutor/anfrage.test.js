import { describe, expect, it } from "vitest";
import { frageAusAuswahl, hoereTutorAnfragen, sendeAnTutor, setzeTutorAnfragenZurueck, tutorHoertZu } from "./anfrage";
describe("TutorAnfrage", () => {
    it("formats question for erklaeren and uebersetzen", () => {
        expect(frageAusAuswahl("erklaeren", "Lorentzkraft")).toBe("Erkläre: „Lorentzkraft“");
        expect(frageAusAuswahl("uebersetzen", "curl of a vector field")).toBe("Übersetze ins Deutsche (bzw. ins Englische, wenn schon deutsch): „curl of a vector field“");
    });
    it("trims whitespace from text", () => {
        expect(frageAusAuswahl("erklaeren", "  Maxwell-Gleichungen \n ")).toBe("Erkläre: „Maxwell-Gleichungen“");
    });
    it("reports whether tutor is listening", () => {
        setzeTutorAnfragenZurueck();
        expect(tutorHoertZu()).toBe(false);
        const stop = hoereTutorAnfragen(() => { });
        expect(tutorHoertZu()).toBe(true);
        stop();
        expect(tutorHoertZu()).toBe(false);
    });
    it("notifies listeners and stops after unregister", () => {
        setzeTutorAnfragenZurueck();
        const liste = [];
        const stop = hoereTutorAnfragen((a) => liste.push(a));
        const ok1 = sendeAnTutor({ aktion: "erklaeren", text: "E=mc²" });
        expect(ok1).toBe(true);
        expect(liste).toEqual([{ aktion: "erklaeren", text: "E=mc²" }]);
        stop();
        const ok2 = sendeAnTutor({ aktion: "uebersetzen", text: "entropy" });
        expect(ok2).toBe(false);
        expect(liste).toHaveLength(1);
    });
});
